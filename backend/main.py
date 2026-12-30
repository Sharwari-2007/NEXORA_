"""NIVAARAN — Unified District Grievance & Civic Accountability Portal (FastAPI Backend)."""
import json
import os
import uuid
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, Header, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from PIL import Image
from pydantic import BaseModel, Field

from auth import (
    MAX_OTP_ATTEMPTS,
    OTP_COOLDOWN_SECONDS,
    OTP_TTL_SECONDS,
    DeliveryConfigError,
    DeliveryProviderError,
    authorize_role_identifier,
    create_session_token,
    decode_session_token,
    deliver_otp,
    generate_otp,
    hash_otp,
    mask_identifier,
    normalize_and_validate_identifier,
    verify_otp_hash,
)
from database import (
    ESCALATION_LADDER,
    OFFICER_BY_LEVEL,
    VALID_DEPARTMENTS,
    get_conn,
    init_db,
    iso_str,
    now_utc,
    parse_iso,
    seed_demo_data,
)
from excel_export import build_audit_workbook
from firewall import inspect_grievance_submission
from forensics import SAMPLE_DIR, analyze_evidence, decode_base64_image
from ai_cluster_engine import assign_48h_cluster, MODEL_VERSION as CLUSTER_MODEL_VERSION
from sahayak import handle_sahayak_chat
from security import inspect_and_sanitize, mask_grievance_record
from voice_parser import parse_voice_transcript

app = FastAPI(
    title="NIVAARAN — Nanded District Grievance Redressal API",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173", "*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    init_db()


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def require_roles(
    authorization: Optional[str],
    allowed_roles: set[str],
    token_query: Optional[str] = None,
) -> Dict[str, Any]:
    """Verify signed HS256 Bearer token (or ?token= for downloads) and enforce role."""
    raw_token = None
    if authorization and authorization.startswith("Bearer "):
        raw_token = authorization.split(" ", 1)[1].strip()
    elif token_query:
        raw_token = token_query.strip()

    if not raw_token:
        raise HTTPException(status_code=401, detail="Authentication token required.")

    payload = decode_session_token(raw_token)
    if not payload:
        raise HTTPException(status_code=401, detail="Invalid or expired session token.")

    role = payload.get("role")
    if role not in allowed_roles:
        raise HTTPException(
            status_code=403,
            detail=f"Forbidden: role '{role}' cannot access this resource. Required: {sorted(allowed_roles)}.",
        )
    return payload


def get_simulated_now(conn) -> tuple[datetime, int]:
    row_offset = conn.execute(
        "SELECT value FROM system_state WHERE key = 'simulated_clock_offset_days'"
    ).fetchone()
    row_base = conn.execute(
        "SELECT value FROM system_state WHERE key = 'base_reference_time'"
    ).fetchone()
    offset_days = int(row_offset["value"]) if row_offset else 0
    base_time = parse_iso(row_base["value"]) if row_base else now_utc()
    # Keep real elapsed seconds since startup minimal, add simulated offset
    return base_time + timedelta(days=offset_days), offset_days


def get_active_policy(conn) -> Dict[str, Any]:
    row = conn.execute(
        "SELECT * FROM policy_versions WHERE is_active = 1 LIMIT 1"
    ).fetchone()
    if not row:
        raise HTTPException(status_code=500, detail="No active policy version configured.")
    return {
        "version": row["version"],
        "description": row["description"],
        "rules": json.loads(row["rules_json"]),
        "applied_at": row["applied_at"],
        "applied_by": row["applied_by"],
    }


def add_audit_log(
    conn,
    actor: str,
    action_type: str,
    summary: str,
    grievance_id: Optional[str] = None,
    details: Optional[Dict[str, Any]] = None,
    is_public_trace: bool = True,
) -> None:
    sim_now, _ = get_simulated_now(conn)
    conn.execute(
        """
        INSERT INTO audit_security_logs (timestamp, actor, action_type, grievance_id, summary, details_json, is_public_trace)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            iso_str(sim_now),
            actor,
            action_type,
            grievance_id,
            summary,
            json.dumps(details or {}),
            1 if is_public_trace else 0,
        ),
    )


def serialize_grievance(conn, row, authorized: bool = False) -> Dict[str, Any]:
    rec = mask_grievance_record(dict(row), authorized=authorized)
    rec["extra_fields"] = json.loads(rec.pop("extra_fields_json", "{}"))
    rec["missing_required_fields"] = json.loads(rec.pop("missing_required_fields_json", "[]"))
    rec["evidence_assessment"] = json.loads(rec.pop("evidence_assessment_json", "{}"))
    rec["clock_triggers_applied"] = json.loads(rec.pop("clock_triggers_applied_json", "[]"))
    rec["history"] = json.loads(rec.pop("history_json", "[]"))
    rec["is_silent_citizen_flagged"] = bool(rec["is_silent_citizen_flagged"])
    rec["is_cluster_lead"] = bool(rec.get("is_cluster_lead", 1))
    rec["cluster_id"] = rec.get("cluster_id") or f"CLST-{rec['id']}"
    rec["cluster_confidence"] = float(
        rec.get("cluster_confidence") if rec.get("cluster_confidence") is not None else 1.0
    )
    rec["reporter_id"] = rec.get("reporter_id") or ""
    cid = rec["cluster_id"]
    cluster_count = conn.execute(
        "SELECT COUNT(*) FROM grievances WHERE cluster_id = ?",
        (cid,),
    ).fetchone()[0]
    rec["cluster_size"] = int(cluster_count)
    rec["corroborating_count"] = max(0, int(cluster_count) - 1)
    # Unified combined report tracking (no raw PII of other citizens exposed)
    raw_reporters = json.loads(rec.pop("reporters_json", "[]") or "[]")
    rec["reporters"] = [
        {
            "reporter_id": r.get("reporter_id", ""),
            "submitted_at": r.get("submitted_at", ""),
            "note": r.get("note", ""),
        }
        for r in raw_reporters
    ]
    rec["report_count"] = max(int(rec.get("report_count") or 1), len(rec["reporters"]) or 1, int(cluster_count))
    rec["priority_score"] = max(int(rec.get("priority_score") or 1), rec["report_count"])

    tasks = conn.execute(
        "SELECT * FROM department_tasks WHERE grievance_id = ? ORDER BY task_code",
        (rec["id"],),
    ).fetchall()
    task_list = []
    for t in tasks:
        td = dict(t)
        td["transfer_history"] = json.loads(td.pop("transfer_history_json", "[]"))
        td["loop_detected"] = bool(td["loop_detected"])
        task_list.append(td)
    rec["tasks"] = task_list
    return rec


# ---------------------------------------------------------------------------
# Pydantic Models
# ---------------------------------------------------------------------------
class GrievanceCreate(BaseModel):
    idempotency_key: Optional[str] = None
    title: str = Field(..., min_length=3)
    description: str = Field(..., min_length=5)
    category: str
    ward: str
    geo_grid: str = "19.16N-77.31E"
    location_text: str
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    before_photo_url: Optional[str] = None
    before_photo_base64: Optional[str] = None
    before_photo_filename: Optional[str] = None
    citizen_name: str
    citizen_phone: str
    citizen_aadhaar: str = "0000-0000-0000"
    citizen_address: str = "Nanded"
    reporter_id: Optional[str] = None
    extra_fields: Dict[str, Any] = Field(default_factory=dict)
    multi_department: bool = False


class ExtraFieldsPatch(BaseModel):
    extra_fields: Dict[str, Any]


class ClusterLinkRequest(BaseModel):
    idempotency_key: Optional[str] = None
    title: Optional[str] = ""
    description: Optional[str] = ""
    category: Optional[str] = None
    ward: Optional[str] = None
    geo_grid: Optional[str] = None
    location_text: Optional[str] = ""
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    before_photo_url: Optional[str] = None
    before_photo_base64: Optional[str] = None
    before_photo_filename: Optional[str] = None
    citizen_name: str = "Verified Citizen"
    citizen_phone: str = "9823456710"
    citizen_aadhaar: str = "0000-0000-0000"
    citizen_address: str = "Nanded"
    source: str = "form"  # "form" | "offline_draft" | "offline_queue"


class DisputeRequest(BaseModel):
    reason: str = Field(..., min_length=3)


class SatisfactionRequest(BaseModel):
    rating: int = Field(5, ge=1, le=5)
    note: Optional[str] = ""


class TaskStatusUpdate(BaseModel):
    status: str


class TaskTransferRequest(BaseModel):
    to_department: str
    work_progress_made: bool = False
    note: str = ""


class EvidenceSubmitRequest(BaseModel):
    sample_pair: Optional[str] = None  # "pair1_plausible" | "pair2_suspicious"
    after_image_base64: Optional[str] = None
    before_image_base64: Optional[str] = None
    photo_lat: Optional[float] = None
    photo_lng: Optional[float] = None
    work_progress_summary: Optional[str] = None
    visual_delta_pct: Optional[int] = None


class CloseGrievanceRequest(BaseModel):
    work_progress_summary: Optional[str] = None
    visual_delta_pct: Optional[int] = None
    gps_offset_meters: Optional[int] = None


class ReuseBlockedRequest(BaseModel):
    grievance_id: str
    matched_case_id: str
    dhash: Optional[str] = ""
    hamming_distance: int = 0


class VoiceParseRequest(BaseModel):
    transcript: str = Field(..., min_length=2)
    lang: str = "en"


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1)
    lang: str = "en"
    user_identifier: Optional[str] = None
    pending_draft: Optional[Dict[str, Any]] = None


class PolicyApplyRequest(BaseModel):
    version: str
    description: Optional[str] = None
    rules: Optional[Dict[str, Any]] = None


class ClockAdvanceRequest(BaseModel):
    days: int = Field(..., ge=1, le=30)


class SendOtpRequest(BaseModel):
    identifier: str
    channel: Optional[str] = None  # "sms" | "email"
    role: str = "citizen"  # "citizen" | "officer" | "admin"


class VerifyOtpRequest(BaseModel):
    identifier: str
    channel: Optional[str] = None
    otp: str = Field(..., min_length=6, max_length=6)


class DemoLoginRequest(BaseModel):
    role: str = "citizen"  # "citizen" | "officer" | "admin"


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------
@app.get("/health")
@app.get("/api/health")
def health():
    return {"status": "ok", "service": "NIVAARAN Nanded API"}


@app.post("/api/auth/send-otp")
def send_otp(payload: SendOtpRequest):
    """Validate identifier, store hashed 6-digit OTP, and deliver via SMTP or Local Gateway."""
    try:
        identifier, channel = normalize_and_validate_identifier(payload.identifier, payload.channel)
        role = (payload.role or "citizen").strip().lower()
        if role not in ("citizen", "officer", "admin"):
            raise ValueError("Invalid role. Must be 'citizen', 'officer', or 'admin'.")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    conn = get_conn()
    try:
        real_now = now_utc()
        # 30-second cooldown check for same identifier
        recent = conn.execute(
            "SELECT created_at FROM otp_sessions WHERE identifier = ? ORDER BY id DESC LIMIT 1",
            (identifier,),
        ).fetchone()
        if recent:
            elapsed = (real_now - parse_iso(recent["created_at"])).total_seconds()
            if elapsed < OTP_COOLDOWN_SECONDS:
                wait_sec = int(OTP_COOLDOWN_SECONDS - elapsed) + 1
                raise HTTPException(
                    status_code=429,
                    detail=f"Please wait {wait_sec}s before requesting another OTP.",
                )

        otp = generate_otp()
        otp_hash = hash_otp(otp, identifier)
        expires_at = real_now + timedelta(seconds=OTP_TTL_SECONDS)

        delivery_mode, gateway_otp = deliver_otp(identifier, channel, otp, role)

        conn.execute(
            """
            INSERT INTO otp_sessions (identifier, channel, role, otp_hash, created_at, expires_at, attempts, verified)
            VALUES (?, ?, ?, ?, ?, ?, 0, 0)
            """,
            (identifier, channel, role, otp_hash, iso_str(real_now), iso_str(expires_at)),
        )

        masked = mask_identifier(identifier, channel)

        add_audit_log(
            conn,
            "AUTH_SYSTEM",
            "OTP_ISSUED",
            f"OTP dispatched via {channel.upper()} ({delivery_mode}) to {masked} for role '{role}'.",
            details={"channel": channel, "role": role, "delivery_mode": delivery_mode},
        )
        conn.commit()

        res: Dict[str, Any] = {
            "status": "sent",
            "channel": channel,
            "masked_destination": masked,
            "expires_in_seconds": OTP_TTL_SECONDS,
            "delivery_mode": delivery_mode,
        }
        if delivery_mode == "local_gateway" and gateway_otp:
            res["gateway_otp_notice"] = gateway_otp
        return res
    finally:
        conn.close()


@app.post("/api/auth/demo-login")
def demo_login(payload: DemoLoginRequest):
    """Zero-friction 1-click authenticated session for hackathon evaluation."""
    role = (payload.role or "citizen").strip().lower()
    demo_users = {
        "citizen": ("9823456710", "sms", "98XXXXXX10"),
        "officer": ("officer.nanded@mah.gov.in", "email", "of****@mah.gov.in"),
        "admin": ("admin.nanded@mah.gov.in", "email", "ad****@mah.gov.in"),
    }
    if role not in demo_users:
        raise HTTPException(status_code=422, detail="Invalid role.")
    identifier, channel, masked = demo_users[role]
    token = create_session_token(identifier, masked, role, channel)

    conn = get_conn()
    try:
        add_audit_log(
            conn,
            "AUTH_SYSTEM",
            "DEMO_LOGIN",
            f"Evaluation login granted for role '{role}' ({masked}).",
            details={"role": role, "channel": channel, "mode": "instant_access"},
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "status": "verified",
        "token": token,
        "user": {
            "identifier": identifier,
            "masked_identifier": masked,
            "role": role,
            "channel": channel,
        },
    }


@app.post("/api/auth/verify-otp")
def verify_otp(payload: VerifyOtpRequest):
    """Verify SHA-256 hashed 6-digit OTP (max 3 attempts, 5 min expiry) and issue signed token."""
    try:
        identifier, channel = normalize_and_validate_identifier(payload.identifier, payload.channel)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    submitted_otp = payload.otp.strip()
    if not submitted_otp.isdigit() or len(submitted_otp) != 6:
        raise HTTPException(status_code=422, detail="OTP must be a 6-digit numeric code.")

    conn = get_conn()
    try:
        session = conn.execute(
            """
            SELECT * FROM otp_sessions
            WHERE identifier = ? AND verified = 0
            ORDER BY id DESC LIMIT 1
            """,
            (identifier,),
        ).fetchone()
        if not session:
            raise HTTPException(status_code=404, detail="No active OTP found. Please request a new OTP.")

        real_now = now_utc()
        if real_now > parse_iso(session["expires_at"]):
            raise HTTPException(status_code=401, detail="OTP has expired. Please request a new OTP.")

        if int(session["attempts"]) >= MAX_OTP_ATTEMPTS:
            raise HTTPException(
                status_code=429,
                detail="OTP locked after 3 failed attempts. Please request a new OTP.",
            )

        if not verify_otp_hash(submitted_otp, identifier, session["otp_hash"]):
            new_attempts = int(session["attempts"]) + 1
            conn.execute(
                "UPDATE otp_sessions SET attempts = ? WHERE id = ?",
                (new_attempts, session["id"]),
            )
            masked = mask_identifier(identifier, session["channel"])
            add_audit_log(
                conn,
                "AUTH_SYSTEM",
                "OTP_FAILED",
                f"Failed OTP attempt ({new_attempts}/{MAX_OTP_ATTEMPTS}) for {masked}.",
                details={"attempts": new_attempts},
            )
            conn.commit()
            if new_attempts >= MAX_OTP_ATTEMPTS:
                raise HTTPException(
                    status_code=429,
                    detail="OTP locked after 3 failed attempts. Please request a new OTP.",
                )
            remaining = MAX_OTP_ATTEMPTS - new_attempts
            raise HTTPException(
                status_code=401,
                detail=f"Invalid OTP. {remaining} attempt(s) remaining.",
            )

        # Success: mark verified and issue signed token
        conn.execute("UPDATE otp_sessions SET verified = 1 WHERE id = ?", (session["id"],))
        masked = mask_identifier(identifier, session["channel"])
        token = create_session_token(identifier, masked, session["role"], session["channel"])

        add_audit_log(
            conn,
            "AUTH_SYSTEM",
            "OTP_VERIFIED",
            f"Verified {session['role']} login for {masked} via {session['channel'].upper()}.",
            details={"role": session["role"], "channel": session["channel"]},
        )
        conn.commit()

        return {
            "status": "verified",
            "token": token,
            "user": {
                "identifier": identifier,
                "masked_identifier": masked,
                "role": session["role"],
                "channel": session["channel"],
            },
        }
    finally:
        conn.close()


@app.get("/api/auth/me")
def get_me(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token.")
    token = authorization.split(" ", 1)[1].strip()
    payload = decode_session_token(token)
    if not payload:
        raise HTTPException(status_code=401, detail="Invalid or expired session token.")
    return {"user": payload}


@app.get("/api/state")
def get_state():
    conn = get_conn()
    try:
        sim_now, offset_days = get_simulated_now(conn)
        policy = get_active_policy(conn)
        return {
            "active_policy_version": policy["version"],
            "active_policy": policy,
            "simulated_clock_offset_days": offset_days,
            "simulated_now": iso_str(sim_now),
        }
    finally:
        conn.close()


@app.get("/api/grievances")
def list_grievances(authorized: bool = Query(False)):
    conn = get_conn()
    try:
        rows = conn.execute("SELECT * FROM grievances ORDER BY created_at DESC").fetchall()
        return [serialize_grievance(conn, r, authorized=authorized) for r in rows]
    finally:
        conn.close()


@app.post("/api/chat")
def sahayak_chat(payload: ChatRequest):
    """Grounded NIVAARAN Sahayak endpoint obeying all 7 governance & security rules."""
    conn = get_conn()
    try:
        active_policy = get_active_policy(conn)
        result = handle_sahayak_chat(
            conn=conn,
            message=payload.message,
            lang=payload.lang,
            active_policy=active_policy,
            user_identifier=payload.user_identifier,
            pending_draft=payload.pending_draft,
        )
        audit_ev = result.pop("audit_event", None)
        if audit_ev:
            add_audit_log(
                conn,
                "SECURITY_GUARD",
                audit_ev["action_type"],
                audit_ev["summary"],
                details=audit_ev.get("details", {}),
            )
            conn.commit()
        return result
    finally:
        conn.close()


@app.post("/api/voice/parse")
def parse_voice(payload: VoiceParseRequest):
    """Parse spoken complaint (en/mr/hi), run Ext 02 Injection Guard, and fill Ext 01 dynamic fields."""
    conn = get_conn()
    try:
        policy = get_active_policy(conn)
        rules = policy["rules"]
        # First pass to detect category
        initial = parse_voice_transcript(payload.transcript, lang=payload.lang)
        cat_rule = rules.get(initial["category"], {})
        req_fields = cat_rule.get("required_fields", [])
        parsed = parse_voice_transcript(
            payload.transcript, lang=payload.lang, required_fields=req_fields
        )
        parsed["active_policy_version"] = policy["version"]
        parsed["required_fields"] = req_fields
        parsed["department"] = cat_rule.get("department", "Public Works")
        parsed["sla_days"] = cat_rule.get("sla_days", 5)

        if parsed["quarantined_directives"]:
            add_audit_log(
                conn,
                "SECURITY_GUARD",
                "VOICE_INJECTION_BLOCKED",
                f"Blocked {len(parsed['quarantined_directives'])} adversarial directive(s) from voice input.",
                details={"quarantined_directives": parsed["quarantined_directives"]},
            )
            conn.commit()
        return parsed
    finally:
        conn.close()


@app.post("/api/grievances")
def create_grievance(payload: GrievanceCreate):
    conn = get_conn()
    try:
        # Extension 05: Idempotency Check
        if payload.idempotency_key:
            existing = conn.execute(
                "SELECT * FROM grievances WHERE idempotency_key = ?",
                (payload.idempotency_key,),
            ).fetchone()
            if existing:
                add_audit_log(
                    conn,
                    "AI_SYSTEM",
                    "OFFLINE_SYNC",
                    f"Idempotent replay prevented duplicate for key {payload.idempotency_key}; returned {existing['id']}.",
                    grievance_id=existing["id"],
                    details={"idempotency_key": payload.idempotency_key, "idempotent_replay": True},
                )
                conn.commit()
                res = serialize_grievance(conn, existing, authorized=False)
                res["idempotent_replay"] = True
                return res

        sim_now, _ = get_simulated_now(conn)
        policy = get_active_policy(conn)
        rules = policy["rules"]
        cat_rule = rules.get(
            payload.category,
            {"department": "Public Works", "sla_days": 5, "required_fields": []},
        )

        # Decode uploaded Before image early so firewall can inspect EXIF metadata
        uploaded_img = None
        if payload.before_photo_base64:
            uploaded_img = decode_base64_image(payload.before_photo_base64)

        # Mandatory Baseline "Before" Photo Evidence Check
        has_before_url = bool((payload.before_photo_url or "").strip())
        if not has_before_url and uploaded_img is None:
            raise HTTPException(
                status_code=422,
                detail="Registration Blocked: Baseline 'Before' photo evidence of the affected area is mandatory so the Field Officer can verify and compare repair work upon completion.",
            )

        # Extension 02: Prompt Injection & Metadata Firewall (Text + Filename + EXIF)
        fw_result = inspect_grievance_submission(
            title=payload.title,
            description=payload.description,
            ward=payload.ward,
            location_text=payload.location_text,
            attachment_filename=payload.before_photo_filename or "",
            attachment_image=uploaded_img,
        )
        sanitized_title = fw_result["sanitized_title"]
        sanitized_desc = fw_result["sanitized_description"]
        all_quarantined = [f["raw_snippet"] for f in fw_result["quarantined_findings"]]

        # Generate deterministic sequential ID
        count = conn.execute("SELECT COUNT(*) FROM grievances").fetchone()[0]
        new_id = f"NDD-2026-{101 + count:04d}"
        while conn.execute("SELECT 1 FROM grievances WHERE id = ?", (new_id,)).fetchone():
            count += 1
            new_id = f"NDD-2026-{101 + count:04d}"

        # Check required fields from active policy
        req_fields = cat_rule.get("required_fields", [])
        missing_fields = [f for f in req_fields if not payload.extra_fields.get(f)]

        # Autonomous AI/Backend 48-Hour Clustering & Auto-Merge into ONE Master Ticket
        cluster_meta = assign_48h_cluster(
            conn=conn,
            ticket_id=new_id,
            title=sanitized_title,
            description=sanitized_desc,
            ward=payload.ward,
            category=payload.category,
            sim_now=sim_now,
            location_text=payload.location_text,
        )
        reporter_id_val = (payload.reporter_id or payload.citizen_phone or "").strip()

        # If a matching open master ticket exists within 48h, MERGE directly into it!
        if not cluster_meta["is_cluster_lead"]:
            master_row = conn.execute(
                """
                SELECT * FROM grievances
                WHERE cluster_id = ? AND status NOT IN ('Closed', 'Duplicate')
                ORDER BY is_cluster_lead DESC, created_at ASC LIMIT 1
                """,
                (cluster_meta["cluster_id"],),
            ).fetchone()
            if master_row:
                master_id = master_row["id"]
                existing_reporters = json.loads(master_row["reporters_json"] or "[]")
                if not existing_reporters:
                    existing_reporters.append({
                        "reporter_id": master_row["reporter_id"] or master_row["citizen_phone"],
                        "submitted_at": master_row["created_at"],
                        "note": "Initial report",
                    })
                existing_reporters.append({
                    "reporter_id": reporter_id_val,
                    "submitted_at": iso_str(sim_now),
                    "note": sanitized_title[:120],
                })
                new_report_count = max(int(master_row["report_count"] or 1) + 1, len(existing_reporters))
                new_priority = max(int(master_row["priority_score"] or 1) + 1, new_report_count)

                m_hist = json.loads(master_row["history_json"] or "[]")
                m_hist.append({
                    "timestamp": iso_str(sim_now),
                    "event": f"Auto-merged corroborating citizen report into master ticket {master_id} (Total Combined Reports: {new_report_count}, Priority Score: {new_priority}).",
                })

                conn.execute(
                    """
                    UPDATE grievances
                    SET report_count = ?, priority_score = ?, reporters_json = ?, history_json = ?
                    WHERE id = ?
                    """,
                    (
                        new_report_count,
                        new_priority,
                        json.dumps(existing_reporters),
                        json.dumps(m_hist),
                        master_id,
                    ),
                )

                if fw_result["has_injection"]:
                    add_audit_log(
                        conn,
                        "SECURITY_GUARD",
                        "PROMPT_INJECTION_QUARANTINED",
                        fw_result["detection_reason"],
                        grievance_id=master_id,
                        details={
                            "quarantined_preview": fw_result["quarantined_preview"],
                            "detection_reason": fw_result["detection_reason"],
                            "source_vectors": sorted({f["vector"] for f in fw_result["quarantined_findings"]}),
                            "findings": fw_result["quarantined_findings"],
                            "sanitized_action": fw_result["sanitized_action"],
                        },
                    )

                add_audit_log(
                    conn,
                    "AI_MERGE_ENGINE",
                    "DUPLICATE_MERGED_INTO_MASTER",
                    f"Merged duplicate complaint into master ticket {master_id} (Total Combined Reports: {new_report_count}).",
                    grievance_id=master_id,
                    details={
                        "caseId": master_id,
                        "totalCombinedReports": new_report_count,
                        "priorityScore": new_priority,
                        "similarity_score": cluster_meta["similarity_score"],
                        "model_version": CLUSTER_MODEL_VERSION,
                        "timestamp": iso_str(sim_now),
                    },
                )

                conn.commit()
                updated_master = conn.execute("SELECT * FROM grievances WHERE id = ?", (master_id,)).fetchone()
                res = serialize_grievance(conn, updated_master, authorized=False)
                res["idempotent_replay"] = False
                res["merged_into_master"] = True
                res["master_case_id"] = master_id
                res["total_combined_reports"] = new_report_count
                res["quarantined_directives"] = all_quarantined
                res["merge_message"] = (
                    f"Similar active grievance already registered under Case #{master_id}. "
                    f"Your report has been combined with it (Total Reports: {new_report_count}) so the "
                    f"Field Officer resolves it as one high-priority case—you will receive live updates & Proof Receipt automatically."
                )
                return res

        parent_incident_id = None
        status = "Open"

        sla_days = int(cat_rule["sla_days"])
        deadline_at = sim_now + timedelta(days=sla_days)
        history = [
            {
                "timestamp": iso_str(sim_now),
                "event": f"Case filed under Policy {policy['version']} ({sla_days}-day SLA) -> {cat_rule['department']}",
            }
        ]
        if all_quarantined:
            history.append(
                {
                    "timestamp": iso_str(sim_now),
                    "event": f"Security Guard stripped {len(all_quarantined)} adversarial directive(s); civic issue retained.",
                }
            )
        if not cluster_meta["is_cluster_lead"]:
            history.append(
                {
                    "timestamp": iso_str(sim_now),
                    "event": f"AI silently grouped under 48h cluster {cluster_meta['cluster_id']} ({int(cluster_meta['cluster_confidence'] * 100)}% match) — independent ticket preserved.",
                }
            )

        idem_key = payload.idempotency_key or str(uuid.uuid4())
        from database import WARD_DEFAULT_COORDS
        d_lat, d_lng = WARD_DEFAULT_COORDS.get(payload.ward, (19.1383, 77.3210))
        lat_val = payload.latitude if payload.latitude is not None else d_lat
        lng_val = payload.longitude if payload.longitude is not None else d_lng

        # Save uploaded Before / Problem Photo to backend/uploads/ if base64 provided
        before_url = payload.before_photo_url
        if uploaded_img is not None:
            uploads_dir = os.path.join(os.path.dirname(__file__), "uploads")
            os.makedirs(uploads_dir, exist_ok=True)
            img_rgb = uploaded_img.convert("RGB")
            fname = f"{new_id}_before.jpg"
            img_rgb.save(os.path.join(uploads_dir, fname), format="JPEG", quality=88)
            before_url = f"/uploads/{fname}"

        conn.execute(
            """
            INSERT INTO grievances (
                id, idempotency_key, title, description, sanitized_description,
                category, department, ward, geo_grid, location_text, latitude, longitude, before_photo_url,
                extra_fields_json, missing_required_fields_json,
                citizen_name, citizen_phone, citizen_aadhaar, citizen_address,
                status, escalation_level, assigned_officer, policy_version_applied,
                sla_days, created_at, deadline_at, closed_at, reopened_count,
                parent_incident_id, is_silent_citizen_flagged, reminder_sent_at,
                evidence_status, evidence_assessment_json, clock_triggers_applied_json, history_json,
                reporter_id, cluster_id, cluster_confidence, is_cluster_lead
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                new_id,
                idem_key,
                sanitized_title,
                payload.description,
                sanitized_desc,
                payload.category,
                cat_rule["department"],
                payload.ward,
                payload.geo_grid,
                payload.location_text,
                lat_val,
                lng_val,
                before_url,
                json.dumps(payload.extra_fields),
                json.dumps(missing_fields),
                payload.citizen_name,
                payload.citizen_phone,
                payload.citizen_aadhaar,
                payload.citizen_address,
                status,
                "Duty Officer",
                OFFICER_BY_LEVEL["Duty Officer"],
                policy["version"],
                sla_days,
                iso_str(sim_now),
                iso_str(deadline_at),
                None,
                0,
                parent_incident_id,
                0,
                None,
                "None",
                json.dumps({}),
                json.dumps([]),
                json.dumps(history),
                reporter_id_val,
                cluster_meta["cluster_id"],
                cluster_meta["cluster_confidence"],
                cluster_meta["is_cluster_lead"],
            ),
        )

        # Optional multi-dept task creation
        if payload.multi_department:
            t_a = f"TASK-{new_id[-4:]}-A"
            t_b = f"TASK-{new_id[-4:]}-B"
            t_c = f"TASK-{new_id[-4:]}-C"
            conn.executemany(
                """
                INSERT INTO department_tasks (
                    id, grievance_id, task_code, title, department, status,
                    depends_on_task_id, transfer_history_json, loop_detected, assigned_to, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (t_a, new_id, "A", f"Primary {cat_rule['department']} remediation", cat_rule["department"], "Active", None, json.dumps([]), 0, "Field Squad A", iso_str(sim_now)),
                    (t_b, new_id, "B", "Parallel utility/safety check", "Electricity", "In Progress", None, json.dumps([]), 0, "Electrical Wing", iso_str(sim_now)),
                    (t_c, new_id, "C", "Final surface restoration (Blocked on Task A)", "Road Repairs", "Blocked", t_a, json.dumps([]), 0, "PWD Road Unit", iso_str(sim_now)),
                ],
            )

        if fw_result["has_injection"]:
            add_audit_log(
                conn,
                "SECURITY_GUARD",
                "PROMPT_INJECTION_QUARANTINED",
                fw_result["detection_reason"],
                grievance_id=new_id,
                details={
                    "quarantined_preview": fw_result["quarantined_preview"],
                    "detection_reason": fw_result["detection_reason"],
                    "source_vectors": sorted({f["vector"] for f in fw_result["quarantined_findings"]}),
                    "findings": fw_result["quarantined_findings"],
                    "sanitized_action": fw_result["sanitized_action"],
                },
            )
        else:
            add_audit_log(
                conn,
                "AI_SYSTEM",
                "INTAKE",
                f"Filed {new_id} ({payload.category}) -> {cat_rule['department']} under Policy {policy['version']}.",
                grievance_id=new_id,
                details={"policy_version": policy["version"], "cluster_id": cluster_meta["cluster_id"]},
            )

        # Immutable AI_CLUSTER_ENGINE audit record (zero raw citizen PII)
        add_audit_log(
            conn,
            "AI_CLUSTER_ENGINE",
            "AI_48H_CLUSTER_ASSIGNED",
            f"Ticket {new_id} assigned to {cluster_meta['cluster_id']} (similarity: {cluster_meta['similarity_score']}, model: {CLUSTER_MODEL_VERSION}).",
            grievance_id=new_id,
            details={
                "ticket_id": new_id,
                "cluster_id": cluster_meta["cluster_id"],
                "similarity_score": cluster_meta["similarity_score"],
                "is_cluster_lead": bool(cluster_meta["is_cluster_lead"]),
                "model_version": CLUSTER_MODEL_VERSION,
                "timestamp": iso_str(sim_now),
            },
        )

        conn.commit()
        created = conn.execute("SELECT * FROM grievances WHERE id = ?", (new_id,)).fetchone()
        res = serialize_grievance(conn, created, authorized=False)
        res["idempotent_replay"] = False
        res["quarantined_directives"] = all_quarantined
        return res
    finally:
        conn.close()


@app.post("/api/grievances/{grievance_id}/link-cluster")
def link_draft_to_cluster(grievance_id: str, payload: ClusterLinkRequest):
    """Proactive Draft-to-Cluster Linking: attach corroborating report to active primary cluster."""
    conn = get_conn()
    try:
        primary = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        if not primary:
            raise HTTPException(status_code=404, detail=f"Primary cluster {grievance_id} not found")

        # Idempotent replay guard
        if payload.idempotency_key:
            existing = conn.execute(
                "SELECT * FROM grievances WHERE idempotency_key = ?",
                (payload.idempotency_key,),
            ).fetchone()
            if existing:
                total_linked = conn.execute(
                    "SELECT COUNT(*) FROM grievances WHERE parent_incident_id = ?",
                    (grievance_id,),
                ).fetchone()[0]
                return {
                    "primary_case_id": grievance_id,
                    "linked_report_id": existing["id"],
                    "total_linked_count": total_linked,
                    "idempotent_replay": True,
                    "message": f"Already linked to Active Cluster {grievance_id}.",
                }

        sim_now, _ = get_simulated_now(conn)
        policy = get_active_policy(conn)

        uploaded_img = None
        if payload.before_photo_base64:
            uploaded_img = decode_base64_image(payload.before_photo_base64)

        raw_title = (payload.title or "").strip() or f"Corroborating report for {grievance_id}"
        raw_desc = (payload.description or "").strip() or f"Citizen corroborated active ward cluster {grievance_id} ({primary['title']})."
        fw_result = inspect_grievance_submission(
            title=raw_title,
            description=raw_desc,
            ward=payload.ward or primary["ward"],
            location_text=payload.location_text or primary["location_text"],
            attachment_filename=payload.before_photo_filename or "",
            attachment_image=uploaded_img,
        )

        # Generate linked corroborating ID
        count = conn.execute("SELECT COUNT(*) FROM grievances").fetchone()[0]
        linked_id = f"NDD-LK-{101 + count:04d}"
        while conn.execute("SELECT 1 FROM grievances WHERE id = ?", (linked_id,)).fetchone():
            count += 1
            linked_id = f"NDD-LK-{101 + count:04d}"

        before_url = payload.before_photo_url or primary["before_photo_url"]
        if uploaded_img is not None:
            uploads_dir = os.path.join(os.path.dirname(__file__), "uploads")
            os.makedirs(uploads_dir, exist_ok=True)
            fname = f"{linked_id}_before.jpg"
            uploaded_img.convert("RGB").save(os.path.join(uploads_dir, fname), format="JPEG", quality=88)
            before_url = f"/uploads/{fname}"

        idem_key = payload.idempotency_key or str(uuid.uuid4())
        linked_history = [
            {
                "timestamp": iso_str(sim_now),
                "event": f"Linked directly to active 48h cluster {grievance_id} via AI Cluster Guard (source: {payload.source}). Subscribed citizen to live SLA updates & Right to Dispute.",
            }
        ]

        conn.execute(
            """
            INSERT INTO grievances (
                id, idempotency_key, title, description, sanitized_description,
                category, department, ward, geo_grid, location_text, latitude, longitude, before_photo_url,
                extra_fields_json, missing_required_fields_json,
                citizen_name, citizen_phone, citizen_aadhaar, citizen_address,
                status, escalation_level, assigned_officer, policy_version_applied,
                sla_days, created_at, deadline_at, closed_at, reopened_count,
                parent_incident_id, is_silent_citizen_flagged, reminder_sent_at,
                evidence_status, evidence_assessment_json, clock_triggers_applied_json, history_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                linked_id,
                idem_key,
                fw_result["sanitized_title"],
                raw_desc,
                fw_result["sanitized_description"],
                primary["category"],
                primary["department"],
                primary["ward"],
                primary["geo_grid"],
                payload.location_text or primary["location_text"],
                payload.latitude if payload.latitude is not None else primary["latitude"],
                payload.longitude if payload.longitude is not None else primary["longitude"],
                before_url,
                json.dumps({"subscribed_cluster": grievance_id, "link_source": payload.source}),
                json.dumps([]),
                payload.citizen_name,
                payload.citizen_phone,
                payload.citizen_aadhaar,
                payload.citizen_address,
                "Duplicate",
                primary["escalation_level"],
                primary["assigned_officer"],
                policy["version"],
                primary["sla_days"],
                iso_str(sim_now),
                primary["deadline_at"],
                None,
                0,
                grievance_id,
                0,
                None,
                "None",
                json.dumps({}),
                json.dumps([]),
                json.dumps(linked_history),
            ),
        )

        # Update primary cluster history
        p_hist = json.loads(primary["history_json"] or "[]")
        p_hist.append({
            "timestamp": iso_str(sim_now),
            "event": f"Corroborating citizen report {linked_id} linked to cluster (subscribed to live SMS/Portal SLA updates).",
        })
        conn.execute(
            "UPDATE grievances SET history_json = ? WHERE id = ?",
            (json.dumps(p_hist), grievance_id),
        )

        if fw_result["has_injection"]:
            add_audit_log(
                conn,
                "SECURITY_GUARD",
                "PROMPT_INJECTION_QUARANTINED",
                fw_result["detection_reason"],
                grievance_id=linked_id,
                details={
                    "quarantined_preview": fw_result["quarantined_preview"],
                    "detection_reason": fw_result["detection_reason"],
                    "source_vectors": sorted({f["vector"] for f in fw_result["quarantined_findings"]}),
                    "findings": fw_result["quarantined_findings"],
                    "sanitized_action": fw_result["sanitized_action"],
                },
            )

        # Immutable AI_CLUSTER_GUARD audit entry
        add_audit_log(
            conn,
            "AI_CLUSTER_GUARD",
            "DRAFT_LINKED_TO_CLUSTER",
            f"Citizen draft linked to active 48h cluster {grievance_id} at intake—prevented duplicate ticket creation.",
            grievance_id=grievance_id,
            details={
                "primary_case_id": grievance_id,
                "linked_report_id": linked_id,
                "source": payload.source,
                "subscribed_sla_updates": True,
                "right_to_dispute_enabled": True,
            },
        )

        conn.commit()
        total_linked = conn.execute(
            "SELECT COUNT(*) FROM grievances WHERE parent_incident_id = ?",
            (grievance_id,),
        ).fetchone()[0]
        return {
            "primary_case_id": grievance_id,
            "linked_report_id": linked_id,
            "total_linked_count": total_linked,
            "idempotent_replay": False,
            "message": f"Linked to Active Cluster {grievance_id}! You will receive live SLA updates without creating municipal backlog.",
        }
    finally:
        conn.close()


@app.patch("/api/grievances/{grievance_id}/extra-fields")
def update_extra_fields(grievance_id: str, payload: ExtraFieldsPatch):
    """Extension 01: Save newly required schema field (e.g. nearest_landmark) without resetting case."""
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Grievance not found")

        sim_now, _ = get_simulated_now(conn)
        existing_extra = json.loads(row["extra_fields_json"] or "{}")
        existing_extra.update({k: v for k, v in payload.extra_fields.items() if str(v).strip()})

        missing = json.loads(row["missing_required_fields_json"] or "[]")
        still_missing = [f for f in missing if not existing_extra.get(f)]

        history = json.loads(row["history_json"] or "[]")
        history.append({
            "timestamp": iso_str(sim_now),
            "event": f"Citizen/Officer updated schema fields: {', '.join(payload.extra_fields.keys())} (Case ID {grievance_id} preserved).",
        })

        conn.execute(
            """
            UPDATE grievances
            SET extra_fields_json = ?, missing_required_fields_json = ?, history_json = ?
            WHERE id = ?
            """,
            (json.dumps(existing_extra), json.dumps(still_missing), json.dumps(history), grievance_id),
        )
        add_audit_log(
            conn,
            "CITIZEN",
            "SCHEMA_FIELD_UPDATED",
            f"Updated {list(payload.extra_fields.keys())} on {grievance_id} under live policy.",
            grievance_id=grievance_id,
            details={"extra_fields": existing_extra},
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        return serialize_grievance(conn, updated, authorized=False)
    finally:
        conn.close()


@app.post("/api/grievances/{grievance_id}/dispute")
def dispute_resolution(grievance_id: str, payload: DisputeRequest):
    """Extension 07: Reopen exact same Grievance ID, escalate one level up, assign fresh SLA."""
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Grievance not found")
        if row["status"] != "Closed":
            raise HTTPException(status_code=400, detail="Only Closed cases can be disputed by the citizen.")

        sim_now, _ = get_simulated_now(conn)
        curr_level = row["escalation_level"]
        idx = ESCALATION_LADDER.index(curr_level) if curr_level in ESCALATION_LADDER else 0
        next_level = ESCALATION_LADDER[min(idx + 1, len(ESCALATION_LADDER) - 1)]
        next_officer = OFFICER_BY_LEVEL[next_level]

        sla_days = int(row["sla_days"])
        new_deadline = sim_now + timedelta(days=sla_days)
        reopened_count = int(row["reopened_count"]) + 1

        history = json.loads(row["history_json"] or "[]")
        history.append({
            "timestamp": iso_str(sim_now),
            "event": f"DISPUTE REOPENED (#{reopened_count}): Citizen disputed closure ('{payload.reason}'). Escalated {curr_level} -> {next_level} ({next_officer}). Fresh {sla_days}-day SLA set; original created_at & evidence preserved.",
        })

        conn.execute(
            """
            UPDATE grievances
            SET status = 'Disputed / Reopened', escalation_level = ?, assigned_officer = ?,
                deadline_at = ?, reopened_count = ?, history_json = ?
            WHERE id = ?
            """,
            (next_level, next_officer, iso_str(new_deadline), reopened_count, json.dumps(history), grievance_id),
        )
        # Ensure cluster lead also reopens once if a sibling ticket is disputed
        cid = row["cluster_id"] if "cluster_id" in row.keys() else None
        if cid:
            conn.execute(
                """
                UPDATE grievances
                SET status = 'Disputed / Reopened', escalation_level = ?, assigned_officer = ?,
                    deadline_at = ?, reopened_count = reopened_count + 1
                WHERE cluster_id = ? AND id != ? AND is_cluster_lead = 1
                """,
                (next_level, next_officer, iso_str(new_deadline), cid, grievance_id),
            )
        add_audit_log(
            conn,
            "CITIZEN",
            "CITIZEN_DISPUTE_REOPENED",
            f"{grievance_id} disputed & reopened by citizen ('{payload.reason}'); escalated {curr_level} -> {next_level}.",
            grievance_id=grievance_id,
            details={"reason": payload.reason, "previous_level": curr_level, "new_level": next_level, "new_deadline": iso_str(new_deadline)},
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        return serialize_grievance(conn, updated, authorized=False)
    finally:
        conn.close()


@app.post("/api/grievances/{grievance_id}/confirm-satisfied")
def confirm_citizen_satisfaction(grievance_id: str, payload: SatisfactionRequest):
    """Citizen confirms satisfaction on a Civic Proof Receipt and records 1-5 star rating."""
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Grievance not found")
        if row["status"] != "Closed":
            raise HTTPException(status_code=400, detail="Only Closed receipts can be confirmed.")

        sim_now, _ = get_simulated_now(conn)
        extra = json.loads(row["extra_fields_json"] or "{}")
        extra["citizen_confirmed"] = True
        extra["citizen_rating"] = int(payload.rating)
        extra["citizen_feedback_note"] = (payload.note or "").strip()
        extra["citizen_confirmed_at"] = iso_str(sim_now)

        history = json.loads(row["history_json"] or "[]")
        history.append({
            "timestamp": iso_str(sim_now),
            "event": f"CITIZEN CONFIRMED RECEIPT RCPT-{grievance_id} ({payload.rating}/5 stars).",
        })
        conn.execute(
            "UPDATE grievances SET extra_fields_json = ?, history_json = ? WHERE id = ?",
            (json.dumps(extra), json.dumps(history), grievance_id),
        )
        add_audit_log(
            conn,
            "CITIZEN",
            "CITIZEN_RECEIPT_CONFIRMED",
            f"Citizen confirmed satisfaction for RCPT-{grievance_id} with {payload.rating}/5 stars.",
            grievance_id=grievance_id,
            details={"rating": payload.rating, "receipt_id": f"RCPT-{grievance_id}", "note": payload.note or ""},
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        return serialize_grievance(conn, updated, authorized=False)
    finally:
        conn.close()


@app.post("/api/grievances/{grievance_id}/reminder")
def send_silent_citizen_reminder(grievance_id: str):
    """Extension 05: Silent citizen reminder — never auto-closes or assumes consent."""
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Grievance not found")

        sim_now, _ = get_simulated_now(conn)
        history = json.loads(row["history_json"] or "[]")
        history.append({
            "timestamp": iso_str(sim_now),
            "event": "Automated SMS/IVR reminder sent to silent citizen. Flagged for human verification (silence never counts as consent or auto-close).",
        })

        conn.execute(
            """
            UPDATE grievances
            SET is_silent_citizen_flagged = 1, reminder_sent_at = ?, history_json = ?
            WHERE id = ?
            """,
            (iso_str(sim_now), json.dumps(history), grievance_id),
        )
        add_audit_log(
            conn,
            "AI_SYSTEM",
            "SILENT_CITIZEN_REMINDER",
            f"Reminder sent for {grievance_id}; flagged for human verification (no auto-close).",
            grievance_id=grievance_id,
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        return serialize_grievance(conn, updated, authorized=False)
    finally:
        conn.close()


@app.post("/api/evidence/log-reuse-blocked")
def log_evidence_reuse_blocked(payload: ReuseBlockedRequest):
    """Log cross-ticket perceptual hash reuse attempt into immutable Audit & Security Log."""
    conn = get_conn()
    try:
        add_audit_log(
            conn,
            "SECURITY_GUARD",
            "EVIDENCE_REUSE_BLOCKED",
            f"Cross-Ticket Photo Reuse Blocked on {payload.grievance_id}: matched Case #{payload.matched_case_id} (Hamming distance {payload.hamming_distance}).",
            grievance_id=payload.grievance_id,
            details={
                "grievance_id": payload.grievance_id,
                "matched_case_id": payload.matched_case_id,
                "dhash": payload.dhash,
                "hamming_distance": payload.hamming_distance,
            },
        )
        conn.commit()
        return {"logged": True}
    finally:
        conn.close()


@app.post("/api/grievances/{grievance_id}/close")
def close_grievance(
    grievance_id: str,
    payload: Optional[CloseGrievanceRequest] = None,
    authorization: Optional[str] = Header(None),
):
    require_roles(authorization, {"officer", "admin"})
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Grievance not found")

        # Extension 03: Check all department tasks are completed
        incomplete = conn.execute(
            "SELECT id, title, status FROM department_tasks WHERE grievance_id = ? AND status != 'Completed'",
            (grievance_id,),
        ).fetchall()
        if incomplete:
            names = ", ".join(f"{t['id']} ({t['status']})" for t in incomplete)
            raise HTTPException(
                status_code=409,
                detail=f"Cannot close {grievance_id}: pending/blocked department tasks remain ({names}).",
            )

        if row["evidence_status"] == "Needs Human Review":
            raise HTTPException(
                status_code=409,
                detail="Evidence is flagged NEEDS_HUMAN_REVIEW. Officer human sign-off is required before closing.",
            )

        sim_now, _ = get_simulated_now(conn)
        extra = json.loads(row["extra_fields_json"] or "{}")
        if payload:
            if payload.work_progress_summary:
                extra["work_progress_summary"] = payload.work_progress_summary.strip()
            if payload.visual_delta_pct is not None:
                extra["visual_delta_pct"] = int(payload.visual_delta_pct)
            if payload.gps_offset_meters is not None:
                extra["gps_offset_meters"] = int(payload.gps_offset_meters)
        history = json.loads(row["history_json"] or "[]")
        history.append({
            "timestamp": iso_str(sim_now),
            "event": f"Grievance verified and marked Closed by Officer."
            + (f" Summary: {payload.work_progress_summary.strip()}" if payload and payload.work_progress_summary else ""),
        })
        conn.execute(
            "UPDATE grievances SET status = 'Closed', closed_at = ?, extra_fields_json = ?, history_json = ? WHERE id = ?",
            (iso_str(sim_now), json.dumps(extra), json.dumps(history), grievance_id),
        )
        add_audit_log(
            conn,
            "OFFICER",
            "CASE_CLOSED",
            f"Grievance {grievance_id} closed after verification.",
            grievance_id=grievance_id,
        )

        # Propagate resolution & individual Proof Receipts to all corroborating tickets in cluster_id
        cid = row["cluster_id"] if "cluster_id" in row.keys() else None
        if cid:
            siblings = conn.execute(
                "SELECT id, history_json FROM grievances WHERE cluster_id = ? AND id != ? AND status != 'Closed'",
                (cid, grievance_id),
            ).fetchall()
            for sib in siblings:
                shist = json.loads(sib["history_json"] or "[]")
                shist.append({
                    "timestamp": iso_str(sim_now),
                    "event": f"Cluster {cid} resolved & verified — individual Civic Proof Receipt RCPT-{sib['id']} issued.",
                })
                conn.execute(
                    "UPDATE grievances SET status = 'Closed', closed_at = ?, evidence_status = 'Verified', history_json = ? WHERE id = ?",
                    (iso_str(sim_now), json.dumps(shist), sib["id"]),
                )
                add_audit_log(
                    conn,
                    "AI_CLUSTER_ENGINE",
                    "CLUSTER_RESOLUTION_PROPAGATED",
                    f"Resolution propagated to corroborating ticket {sib['id']} in {cid}.",
                    grievance_id=sib["id"],
                    details={"cluster_id": cid, "ticket_id": sib["id"], "model_version": CLUSTER_MODEL_VERSION},
                )
        conn.commit()
        updated = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        return serialize_grievance(conn, updated, authorized=False)
    finally:
        conn.close()


@app.get("/api/sample-images/{filename}")
def get_sample_image(filename: str):
    safe_name = os.path.basename(filename)
    path = os.path.join(SAMPLE_DIR, safe_name)
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail="Sample image not found")
    return FileResponse(path, media_type="image/jpeg")


@app.get("/uploads/{filename}")
def get_uploaded_image(filename: str):
    safe_name = os.path.basename(filename)
    uploads_dir = os.path.join(os.path.dirname(__file__), "uploads")
    path = os.path.join(uploads_dir, safe_name)
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail="Uploaded image not found")
    return FileResponse(path, media_type="image/jpeg")


def _load_citizen_before_image(before_url: Optional[str]) -> Optional[Image.Image]:
    if not before_url:
        return None
    if before_url.startswith("/api/sample-images/"):
        fname = os.path.basename(before_url)
        p = os.path.join(SAMPLE_DIR, fname)
        if os.path.isfile(p):
            return Image.open(p)
    if before_url.startswith("/uploads/"):
        fname = os.path.basename(before_url)
        p = os.path.join(os.path.dirname(__file__), "uploads", fname)
        if os.path.isfile(p):
            return Image.open(p)
    return None


@app.post("/api/grievances/{grievance_id}/evidence")
def submit_evidence(
    grievance_id: str,
    payload: EvidenceSubmitRequest,
    authorization: Optional[str] = Header(None),
):
    """Extension 04: Compare Citizen's Before photo against Officer's After photo."""
    require_roles(authorization, {"officer", "admin"})
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Grievance not found")

        # Always prefer citizen's stored Before / Problem photo
        before_img: Optional[Image.Image] = _load_citizen_before_image(row["before_photo_url"])
        after_img: Optional[Image.Image] = None

        if payload.sample_pair == "pair1_plausible":
            if before_img is None:
                before_img = Image.open(os.path.join(SAMPLE_DIR, "pair1_before_pothole.jpg"))
            after_img = Image.open(os.path.join(SAMPLE_DIR, "pair1_after_fixed.jpg"))
        elif payload.sample_pair == "pair2_suspicious":
            if before_img is None:
                before_img = Image.open(os.path.join(SAMPLE_DIR, "pair1_before_pothole.jpg"))
            after_img = Image.open(os.path.join(SAMPLE_DIR, "pair2_after_reused_cropped.jpg"))
        elif payload.after_image_base64:
            after_img = decode_base64_image(payload.after_image_base64)
            if before_img is None and payload.before_image_base64:
                before_img = decode_base64_image(payload.before_image_base64)
        else:
            raise HTTPException(status_code=400, detail="Provide either sample_pair or after_image_base64.")

        archive_rows = conn.execute(
            "SELECT case_id, dhash, width, height FROM image_hash_archive WHERE case_id != ?",
            (grievance_id,),
        ).fetchall()
        prior_hashes = [(r["case_id"], r["dhash"], (r["width"], r["height"])) for r in archive_rows]

        # Default demo coordinates for built-in sample pairs
        photo_lat = payload.photo_lat
        photo_lng = payload.photo_lng
        if payload.sample_pair == "pair2_suspicious" and photo_lat is None:
            # Simulate mismatched GPS (~950m away) for anti-spoofing comparison map
            c_lat = row["latitude"] if row["latitude"] is not None else 19.1663
            c_lng = row["longitude"] if row["longitude"] is not None else 77.3104
            photo_lat = round(c_lat + 0.0072, 5)
            photo_lng = round(c_lng + 0.0054, 5)

        assessment = analyze_evidence(
            after_image=after_img,
            before_image=before_img,
            prior_hashes=prior_hashes,
            expected_location=f"{row['ward']} ({row['location_text']})",
            citizen_lat=row["latitude"],
            citizen_lng=row["longitude"],
            photo_lat_override=photo_lat,
            photo_lng_override=photo_lng,
        )

        sim_now, _ = get_simulated_now(conn)
        is_review = assessment["verdict"] == "NEEDS_HUMAN_REVIEW"
        new_ev_status = "Needs Human Review" if is_review else "Verified (Awaiting Officer Sign-off)"
        new_status = "Needs Human Review" if is_review else row["status"]

        history = json.loads(row["history_json"] or "[]")
        history.append({
            "timestamp": iso_str(sim_now),
            "event": f"Field evidence analyzed: {assessment['verdict']} (dHash={assessment['after_dhash']}). AI never auto-closes.",
        })

        conn.execute(
            """
            UPDATE grievances
            SET evidence_status = ?, evidence_assessment_json = ?, status = ?, history_json = ?
            WHERE id = ?
            """,
            (new_ev_status, json.dumps(assessment), new_status, json.dumps(history), grievance_id),
        )
        add_audit_log(
            conn,
            "AI_SYSTEM",
            "EVIDENCE_FORENSICS",
            f"Forensic check on {grievance_id}: {assessment['verdict']}.",
            grievance_id=grievance_id,
            details=assessment,
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        return serialize_grievance(conn, updated, authorized=False)
    finally:
        conn.close()


@app.post("/api/grievances/{grievance_id}/evidence/signoff")
def signoff_evidence(grievance_id: str, authorization: Optional[str] = Header(None)):
    """Officer human-in-the-loop sign-off on evidence."""
    require_roles(authorization, {"officer", "admin"})
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Grievance not found")
        sim_now, _ = get_simulated_now(conn)
        history = json.loads(row["history_json"] or "[]")
        history.append({
            "timestamp": iso_str(sim_now),
            "event": "Human Officer signed off on field evidence verification.",
        })
        new_status = "In Progress" if row["status"] == "Needs Human Review" else row["status"]
        conn.execute(
            "UPDATE grievances SET evidence_status = 'Verified', status = ?, history_json = ? WHERE id = ?",
            (new_status, json.dumps(history), grievance_id),
        )
        add_audit_log(
            conn,
            "OFFICER",
            "EVIDENCE_SIGNOFF",
            f"Officer signed off on evidence for {grievance_id}.",
            grievance_id=grievance_id,
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM grievances WHERE id = ?", (grievance_id,)).fetchone()
        return serialize_grievance(conn, updated, authorized=False)
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Extension 03: Department Tasks, Dependencies & Anti-Loop Breaker
# ---------------------------------------------------------------------------
@app.post("/api/tasks/{task_id}/status")
def update_task_status(
    task_id: str,
    payload: TaskStatusUpdate,
    authorization: Optional[str] = Header(None),
):
    require_roles(authorization, {"officer", "admin"})
    conn = get_conn()
    try:
        task = conn.execute("SELECT * FROM department_tasks WHERE id = ?", (task_id,)).fetchone()
        if not task:
            raise HTTPException(status_code=404, detail="Task not found")

        if task["loop_detected"]:
            raise HTTPException(
                status_code=409,
                detail=f"Task {task_id} is frozen (LOOP_DETECTED) and assigned to District Senior Officer.",
            )

        # Enforce dependency state machine
        if task["depends_on_task_id"] and payload.status in ("In Progress", "Completed"):
            dep = conn.execute(
                "SELECT id, department, status FROM department_tasks WHERE id = ?",
                (task["depends_on_task_id"],),
            ).fetchone()
            if dep and dep["status"] != "Completed":
                add_audit_log(
                    conn,
                    "AI_SYSTEM",
                    "DEPENDENCY_BLOCKED",
                    f"Blocked {task_id} transition to {payload.status}; waiting on {dep['id']} ({dep['department']}).",
                    grievance_id=task["grievance_id"],
                )
                conn.commit()
                raise HTTPException(
                    status_code=409,
                    detail=f"BLOCKED: Waiting on {dep['department']} Task ({dep['id']}) to be Completed first.",
                )

        sim_now, _ = get_simulated_now(conn)
        conn.execute(
            "UPDATE department_tasks SET status = ?, updated_at = ? WHERE id = ?",
            (payload.status, iso_str(sim_now), task_id),
        )

        # If this task just completed, unblock any dependent tasks
        unblocked_ids = []
        if payload.status == "Completed":
            dependents = conn.execute(
                "SELECT id FROM department_tasks WHERE depends_on_task_id = ? AND status = 'Blocked'",
                (task_id,),
            ).fetchall()
            for d in dependents:
                conn.execute(
                    "UPDATE department_tasks SET status = 'Active', updated_at = ? WHERE id = ?",
                    (iso_str(sim_now), d["id"]),
                )
                unblocked_ids.append(d["id"])

        add_audit_log(
            conn,
            "OFFICER",
            "TASK_STATUS_UPDATED",
            f"Task {task_id} marked {payload.status}." + (f" Unblocked: {', '.join(unblocked_ids)}." if unblocked_ids else ""),
            grievance_id=task["grievance_id"],
        )
        conn.commit()
        return {"task_id": task_id, "status": payload.status, "unblocked_tasks": unblocked_ids}
    finally:
        conn.close()


@app.post("/api/tasks/{task_id}/transfer")
def transfer_task(
    task_id: str,
    payload: TaskTransferRequest,
    authorization: Optional[str] = Header(None),
):
    require_roles(authorization, {"officer", "admin"})
    conn = get_conn()
    try:
        task = conn.execute("SELECT * FROM department_tasks WHERE id = ?", (task_id,)).fetchone()
        if not task:
            raise HTTPException(status_code=404, detail="Task not found")

        if task["loop_detected"]:
            raise HTTPException(
                status_code=409,
                detail="Transfers are FROZEN (LOOP_DETECTED). Responsibility locked to District Senior Officer.",
            )

        if payload.to_department not in VALID_DEPARTMENTS:
            raise HTTPException(status_code=400, detail=f"Unknown department: {payload.to_department}")

        sim_now, _ = get_simulated_now(conn)
        transfers = json.loads(task["transfer_history_json"] or "[]")
        visited_depts = {t["from_dept"] for t in transfers} | {t["to_dept"] for t in transfers} | {task["department"]}

        # Anti-Loop Rule: bouncing back to a previously visited department without work progress
        if payload.to_department in visited_depts and not payload.work_progress_made:
            transfers.append({
                "from_dept": task["department"],
                "to_dept": payload.to_department,
                "timestamp": iso_str(sim_now),
                "work_progress_made": False,
                "note": f"BLOCKED LOOP: {payload.note or 'Attempted bounce-back without progress'}",
            })
            conn.execute(
                """
                UPDATE department_tasks
                SET loop_detected = 1, status = 'Blocked', department = 'District Senior Officer',
                    assigned_to = ?, transfer_history_json = ?, updated_at = ?
                WHERE id = ?
                """,
                (OFFICER_BY_LEVEL["Senior Officer"], json.dumps(transfers), iso_str(sim_now), task_id),
            )
            conn.execute(
                """
                UPDATE grievances
                SET escalation_level = 'Senior Officer', assigned_officer = ?
                WHERE id = ?
                """,
                (OFFICER_BY_LEVEL["Senior Officer"], task["grievance_id"]),
            )
            add_audit_log(
                conn,
                "AI_SYSTEM",
                "LOOP_DETECTED",
                f"Hand-off loop detected on {task_id} ({task['department']} -> {payload.to_department} without progress). Transfers frozen; assigned to District Senior Officer.",
                grievance_id=task["grievance_id"],
                details={"transfers": transfers},
            )
            conn.commit()
            return {
                "loop_detected": True,
                "task_id": task_id,
                "assigned_to": OFFICER_BY_LEVEL["Senior Officer"],
                "message": "LOOP_DETECTED: Routing frozen and auto-assigned to District Senior Officer.",
            }

        transfers.append({
            "from_dept": task["department"],
            "to_dept": payload.to_department,
            "timestamp": iso_str(sim_now),
            "work_progress_made": payload.work_progress_made,
            "note": payload.note or "Standard hand-off",
        })
        conn.execute(
            """
            UPDATE department_tasks
            SET department = ?, transfer_history_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (payload.to_department, json.dumps(transfers), iso_str(sim_now), task_id),
        )
        add_audit_log(
            conn,
            "OFFICER",
            "TASK_TRANSFERRED",
            f"Task {task_id} transferred from {task['department']} to {payload.to_department}.",
            grievance_id=task["grievance_id"],
        )
        conn.commit()
        return {"loop_detected": False, "task_id": task_id, "department": payload.to_department}
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Extension 01: Live Policy & Schema Changes (V1 -> V2 -> V3 -> V4)
# ---------------------------------------------------------------------------
@app.get("/api/policies")
def list_policies():
    conn = get_conn()
    try:
        rows = conn.execute("SELECT * FROM policy_versions ORDER BY version").fetchall()
        return [
            {
                "version": r["version"],
                "description": r["description"],
                "rules": json.loads(r["rules_json"]),
                "applied_at": r["applied_at"],
                "applied_by": r["applied_by"],
                "is_active": bool(r["is_active"]),
            }
            for r in rows
        ]
    finally:
        conn.close()


@app.post("/api/policies/apply")
def apply_policy(
    payload: PolicyApplyRequest,
    authorization: Optional[str] = Header(None),
):
    require_roles(authorization, {"admin"})
    conn = get_conn()
    try:
        sim_now, _ = get_simulated_now(conn)
        current_active = get_active_policy(conn)

        # Idempotency check: applying already-active policy version does nothing twice
        if payload.version == current_active["version"] and payload.rules is None:
            add_audit_log(
                conn,
                "POLICY_ENGINE",
                "POLICY_IDEMPOTENT_NOOP",
                f"Policy {payload.version} is already active; idempotent no-op (zero duplicate updates).",
            )
            conn.commit()
            return {
                "status": "already_active",
                "idempotent": True,
                "active_version": payload.version,
                "migrated_cases": [],
                "message": f"Policy {payload.version} is already active. Zero duplicate work orders or mutations created.",
            }

        # Load target rules either from DB preset or custom payload
        preset = conn.execute(
            "SELECT * FROM policy_versions WHERE version = ?", (payload.version,)
        ).fetchone()

        if payload.rules is not None:
            rules = payload.rules
            desc = payload.description or f"Policy {payload.version}"
        elif preset:
            rules = json.loads(preset["rules_json"])
            desc = preset["description"]
        else:
            raise HTTPException(status_code=404, detail=f"Policy version {payload.version} not found.")

        # Validate rules (catches V4 deliberately invalid update: negative SLA or unknown department)
        errors: List[str] = []
        for cat, cfg in rules.items():
            dept = cfg.get("department", "")
            sla = cfg.get("sla_days")
            if dept not in VALID_DEPARTMENTS:
                errors.append(f"Category '{cat}': department '{dept}' is not a registered Nanded District department.")
            if not isinstance(sla, int) or sla < 1:
                errors.append(f"Category '{cat}': sla_days must be a positive integer (>= 1), got {sla!r}.")

        if errors:
            add_audit_log(
                conn,
                "POLICY_ENGINE",
                "POLICY_REJECTED",
                f"Rejected invalid policy {payload.version}: {'; '.join(errors)}",
                details={"version": payload.version, "errors": errors, "kept_active": current_active["version"]},
            )
            conn.commit()
            raise HTTPException(
                status_code=400,
                detail={
                    "message": f"Policy {payload.version} validation failed. Active policy {current_active['version']} remains unchanged.",
                    "errors": errors,
                    "kept_active": current_active["version"],
                },
            )

        # Activate new policy version
        conn.execute("UPDATE policy_versions SET is_active = 0")
        if preset:
            conn.execute(
                "UPDATE policy_versions SET is_active = 1, rules_json = ?, applied_at = ?, applied_by = ? WHERE version = ?",
                (json.dumps(rules), iso_str(sim_now), "District Admin Console", payload.version),
            )
        else:
            conn.execute(
                "INSERT INTO policy_versions (version, description, rules_json, applied_at, applied_by, is_active) VALUES (?, ?, ?, ?, ?, 1)",
                (payload.version, desc, json.dumps(rules), iso_str(sim_now), "District Admin Console"),
            )
        conn.execute(
            "INSERT OR REPLACE INTO system_state (key, value) VALUES ('active_policy_version', ?)",
            (payload.version,),
        )

        # Live-migrate existing open cases without changing Case ID or resetting form
        open_cases = conn.execute(
            "SELECT * FROM grievances WHERE status NOT IN ('Closed', 'Duplicate')"
        ).fetchall()
        migrated_ids: List[str] = []
        for c in open_cases:
            cat = c["category"]
            if cat in rules:
                new_dept = rules[cat]["department"]
                new_sla = int(rules[cat]["sla_days"])
                req_fields = rules[cat].get("required_fields", [])
                created_dt = parse_iso(c["created_at"])
                new_deadline = created_dt + timedelta(days=new_sla)
                extra = json.loads(c["extra_fields_json"] or "{}")
                missing = [f for f in req_fields if not extra.get(f)]

                if (
                    c["policy_version_applied"] != payload.version
                    or c["department"] != new_dept
                    or int(c["sla_days"]) != new_sla
                    or missing != json.loads(c["missing_required_fields_json"] or "[]")
                ):
                    history = json.loads(c["history_json"] or "[]")
                    history.append({
                        "timestamp": iso_str(sim_now),
                        "event": f"Live Policy {payload.version} applied: Department -> {new_dept}, SLA -> {new_sla}d (recalculated from original created_at). Missing fields: {missing or 'None'}.",
                    })
                    conn.execute(
                        """
                        UPDATE grievances
                        SET department = ?, sla_days = ?, deadline_at = ?,
                            policy_version_applied = ?, missing_required_fields_json = ?, history_json = ?
                        WHERE id = ?
                        """,
                        (
                            new_dept,
                            new_sla,
                            iso_str(new_deadline),
                            payload.version,
                            json.dumps(missing),
                            json.dumps(history),
                            c["id"],
                        ),
                    )
                    migrated_ids.append(c["id"])

        add_audit_log(
            conn,
            "POLICY_ENGINE",
            "POLICY_APPLIED",
            f"Policy {payload.version} activated live. Migrated open cases: {migrated_ids or 'None'}.",
            details={"version": payload.version, "migrated_cases": migrated_ids},
        )
        conn.commit()
        return {
            "status": "applied",
            "idempotent": False,
            "active_version": payload.version,
            "migrated_cases": migrated_ids,
            "message": f"Policy {payload.version} activated live. {len(migrated_ids)} open case(s) updated with zero downtime.",
        }
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Extension 07: Simulated Governance Clock & SLA Escalation Ladder
# ---------------------------------------------------------------------------
@app.post("/api/clock/advance")
def advance_clock(
    payload: ClockAdvanceRequest,
    authorization: Optional[str] = Header(None),
):
    require_roles(authorization, {"admin"})
    conn = get_conn()
    try:
        _, curr_offset = get_simulated_now(conn)
        new_offset = curr_offset + payload.days
        conn.execute(
            "INSERT OR REPLACE INTO system_state (key, value) VALUES ('simulated_clock_offset_days', ?)",
            (str(new_offset),),
        )
        sim_now, _ = get_simulated_now(conn)

        open_cases = conn.execute(
            "SELECT * FROM grievances WHERE status NOT IN ('Closed', 'Duplicate', 'Critical - Human Intervention Required')"
        ).fetchall()
        escalated: List[Dict[str, str]] = []

        for c in open_cases:
            deadline = parse_iso(c["deadline_at"])
            if sim_now > deadline:
                curr_level = c["escalation_level"]
                triggers = json.loads(c["clock_triggers_applied_json"] or "[]")
                trigger_key = f"{curr_level}@{c['deadline_at']}"
                if trigger_key in triggers:
                    continue

                triggers.append(trigger_key)
                history = json.loads(c["history_json"] or "[]")

                if curr_level == "Senior Officer":
                    new_status = "Critical - Human Intervention Required"
                    history.append({
                        "timestamp": iso_str(sim_now),
                        "event": "CRITICAL: Senior Officer SLA deadline missed under simulated clock. Flagged CRITICAL — HUMAN INTERVENTION REQUIRED.",
                    })
                    conn.execute(
                        "UPDATE grievances SET status = ?, clock_triggers_applied_json = ?, history_json = ? WHERE id = ?",
                        (new_status, json.dumps(triggers), json.dumps(history), c["id"]),
                    )
                    add_audit_log(
                        conn,
                        "SLA_CLOCK",
                        "SLA_CRITICAL_BREACH",
                        f"{c['id']} missed Senior Officer deadline -> CRITICAL — HUMAN INTERVENTION REQUIRED.",
                        grievance_id=c["id"],
                    )
                    escalated.append({"id": c["id"], "to": "CRITICAL"})
                else:
                    idx = ESCALATION_LADDER.index(curr_level) if curr_level in ESCALATION_LADDER else 0
                    next_level = ESCALATION_LADDER[idx + 1]
                    next_officer = OFFICER_BY_LEVEL[next_level]
                    new_deadline = sim_now + timedelta(days=2)
                    history.append({
                        "timestamp": iso_str(sim_now),
                        "event": f"SLA Deadline Breached -> Auto-escalated {curr_level} -> {next_level} ({next_officer}). Fresh 2-day escalation window set.",
                    })
                    conn.execute(
                        """
                        UPDATE grievances
                        SET escalation_level = ?, assigned_officer = ?, deadline_at = ?,
                            clock_triggers_applied_json = ?, history_json = ?
                        WHERE id = ?
                        """,
                        (next_level, next_officer, iso_str(new_deadline), json.dumps(triggers), json.dumps(history), c["id"]),
                    )
                    add_audit_log(
                        conn,
                        "SLA_CLOCK",
                        "SLA_ESCALATION",
                        f"{c['id']} breached {curr_level} SLA -> escalated to {next_level}.",
                        grievance_id=c["id"],
                    )
                    escalated.append({"id": c["id"], "to": next_level})

        conn.commit()
        return {
            "simulated_clock_offset_days": new_offset,
            "simulated_now": iso_str(sim_now),
            "escalated_cases": escalated,
        }
    finally:
        conn.close()


@app.post("/api/clock/reset")
def reset_clock(authorization: Optional[str] = Header(None)):
    require_roles(authorization, {"admin"})
    conn = get_conn()
    try:
        conn.execute(
            "INSERT OR REPLACE INTO system_state (key, value) VALUES ('simulated_clock_offset_days', '0')"
        )
        sim_now, _ = get_simulated_now(conn)
        conn.commit()
        return {"simulated_clock_offset_days": 0, "simulated_now": iso_str(sim_now)}
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Extension 06: Recurring Hotspots & Root-Cause Clustering
# ---------------------------------------------------------------------------
@app.get("/api/analytics/hotspots")
def get_hotspots():
    conn = get_conn()
    try:
        rows = conn.execute("SELECT * FROM grievances ORDER BY created_at ASC").fetchall()
        # 1. Burst Duplicates: cases linked via parent_incident_id
        bursts: Dict[str, Dict[str, Any]] = {}
        for r in rows:
            if r["parent_incident_id"]:
                pid = r["parent_incident_id"]
                if pid not in bursts:
                    parent = conn.execute("SELECT * FROM grievances WHERE id = ?", (pid,)).fetchone()
                    bursts[pid] = {
                        "primary_case_id": pid,
                        "title": parent["title"] if parent else pid,
                        "ward": r["ward"],
                        "geo_grid": r["geo_grid"],
                        "category": r["category"],
                        "latitude": parent["latitude"] if parent and parent["latitude"] is not None else r["latitude"],
                        "longitude": parent["longitude"] if parent and parent["longitude"] is not None else r["longitude"],
                        "created_at": parent["created_at"][:10] if parent else r["created_at"][:10],
                        "duplicate_case_ids": [],
                        "window": "Within 48 hours",
                    }
                bursts[pid]["duplicate_case_ids"].append(r["id"])

        # 2. Recurring Hotspots: same geo_grid with >=2 cases separated by >14 days
        by_grid: Dict[str, List[Any]] = {}
        for r in rows:
            if r["status"] != "Duplicate":
                by_grid.setdefault(r["geo_grid"], []).append(r)

        recurring: List[Dict[str, Any]] = []
        for grid, cases in by_grid.items():
            if len(cases) >= 2:
                first_dt = parse_iso(cases[0]["created_at"])
                last_dt = parse_iso(cases[-1]["created_at"])
                span_days = int((last_dt - first_dt).total_seconds() // 86400)
                if span_days >= 14:
                    recurring.append({
                        "geo_grid": grid,
                        "ward": cases[-1]["ward"],
                        "location_text": cases[-1]["location_text"],
                        "span_days": span_days,
                        "case_citations": [
                            {
                                "id": c["id"],
                                "category": c["category"],
                                "status": c["status"],
                                "created_at": c["created_at"][:10],
                                "title": c["title"],
                                "latitude": c["latitude"],
                                "longitude": c["longitude"],
                            }
                            for c in cases
                        ],
                        "diagnostic_advisory": (
                            f"Probable recurring sub-surface infrastructure fault in {cases[-1]['ward']} "
                            f"({len(cases)} separate incidents over {span_days} days despite prior closures); "
                            "requires physical excavation & pressure verification to confirm root cause."
                        ),
                    })

        work_orders = [
            {
                **dict(w),
                "related_case_ids": json.loads(w["related_case_ids_json"]),
            }
            for w in conn.execute("SELECT * FROM preventive_work_orders ORDER BY created_at DESC").fetchall()
        ]

        return {
            "burst_duplicates": list(bursts.values()),
            "recurring_hotspots": recurring,
            "preventive_work_orders": work_orders,
        }
    finally:
        conn.close()


@app.post("/api/analytics/work-orders/{wo_id}/approve")
def approve_work_order(wo_id: str):
    conn = get_conn()
    try:
        wo = conn.execute("SELECT * FROM preventive_work_orders WHERE id = ?", (wo_id,)).fetchone()
        if not wo:
            raise HTTPException(status_code=404, detail="Work order not found")
        conn.execute(
            "UPDATE preventive_work_orders SET status = 'Approved', approved_by = ? WHERE id = ?",
            (OFFICER_BY_LEVEL["Supervisor"], wo_id),
        )
        add_audit_log(
            conn,
            "OFFICER",
            "PREVENTIVE_WORK_ORDER",
            f"Preventive Inspection Work Order {wo_id} approved for {wo['ward']}.",
            details={"work_order_id": wo_id, "related_cases": json.loads(wo["related_case_ids_json"])},
        )
        conn.commit()
        return {"id": wo_id, "status": "Approved", "approved_by": OFFICER_BY_LEVEL["Supervisor"]}
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Audit Logs & Excel Export & Demo Reset
# ---------------------------------------------------------------------------
@app.get("/api/audit-logs")
def get_audit_logs():
    conn = get_conn()
    try:
        rows = conn.execute("SELECT * FROM audit_security_logs ORDER BY id DESC").fetchall()
        return [
            {
                "id": r["id"],
                "timestamp": r["timestamp"],
                "actor": r["actor"],
                "action_type": r["action_type"],
                "grievance_id": r["grievance_id"],
                "summary": r["summary"],
                "details": json.loads(r["details_json"] or "{}"),
                "is_public_trace": bool(r["is_public_trace"]),
            }
            for r in rows
        ]
    finally:
        conn.close()


@app.get("/api/export/excel")
def export_excel(
    authorized: bool = Query(False),
    token: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None),
):
    require_roles(authorization, {"admin"}, token_query=token)
    conn = get_conn()
    try:
        xlsx_bytes = build_audit_workbook(conn, mask_pii=not authorized)
        return Response(
            content=xlsx_bytes,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={
                "Content-Disposition": 'attachment; filename="nivaaran_nanded_audit.xlsx"'
            },
        )
    finally:
        conn.close()


@app.post("/api/demo/reset")
def reset_demo(authorization: Optional[str] = Header(None)):
    require_roles(authorization, {"admin"})
    conn = get_conn()
    try:
        conn.executescript(
            """
            DELETE FROM department_tasks;
            DELETE FROM grievances;
            DELETE FROM policy_versions;
            DELETE FROM audit_security_logs;
            DELETE FROM preventive_work_orders;
            DELETE FROM image_hash_archive;
            DELETE FROM system_state;
            """
        )
        seed_demo_data(conn)
        return {"status": "reset_complete"}
    finally:
        conn.close()
