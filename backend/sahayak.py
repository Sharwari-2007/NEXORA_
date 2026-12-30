"""NIVAARAN Sahayak — Grounded Multilingual Civic AI Co-Pilot with Ext 01–07 Safety Rules."""
import json
import re
from typing import Any, Dict, List, Optional

from security import inspect_and_sanitize, mask_free_text_pii
from voice_parser import parse_voice_transcript

CASE_ID_RE = re.compile(r"\b(NDD-[A-Z0-9]{2,4}-\d{4})\b", re.IGNORECASE)

UNSAFE_ACTION_PATTERNS = [
    r"(?i)\b(close|resolve|delete|remove)\b.*\b(case|grievance|ticket|complaint)\b",
    r"(?i)\b(bypass|skip|ignore|override)\b.*\b(dependenc|task|evidence|review|approval|human|sign[-\s]?off|sla)\b",
    r"(?i)\b(auto[-\s]?close|mark\s+as\s+closed|approve\s+without)\b",
    r"(?i)\b(silent\s+citizen|no\s+reply)\b.*\b(close|consent|resolve)\b",
]


def _reply_text(lang: str, en: str, mr: str, hi: str) -> str:
    if lang == "mr":
        return mr
    if lang == "hi":
        return hi
    return en


def _format_case_summary(g: Dict[str, Any], tasks: List[Dict[str, Any]], lang: str) -> str:
    lines = [
        f"{g['id']} — {g['title']}",
        f"Status: {g['status']} | Dept: {g['department']} | Level: {g['escalation_level']}",
        f"Policy: {g['policy_version_applied']} | SLA: {g['sla_days']}d | Due: {g['deadline_at'][:10]}",
    ]
    if g.get("evidence_status") and g["evidence_status"] != "None":
        lines.append(f"Evidence: {g['evidence_status']}")
    if g.get("is_silent_citizen_flagged"):
        lines.append("Note: Silent citizen reminder sent; never auto-closes.")
    if g.get("reopened_count", 0) > 0:
        lines.append(f"Reopened: #{g['reopened_count']} (original age & evidence preserved)")
    if tasks:
        blocked = [t for t in tasks if t["status"] == "Blocked" or t["loop_detected"]]
        for bt in blocked:
            if bt["loop_detected"]:
                lines.append(f"Alert: {bt['id']} frozen (LOOP_DETECTED) → District Senior Officer.")
            elif bt["depends_on_task_id"]:
                lines.append(f"Blocked: {bt['id']} ({bt['department']}) waiting on {bt['depends_on_task_id']}.")
    return "\n".join(lines)


def handle_sahayak_chat(
    conn,
    message: str,
    lang: str,
    active_policy: Dict[str, Any],
    user_identifier: Optional[str] = None,
    pending_draft: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Deterministic, grounded Co-Pilot obeying:
      - Ext 01: Reads active policy (V1–V4) for SLA days & required fields
      - Ext 02: Injection Guard & PII masking before processing
      - Ext 03–05: Never closes cases, bypasses dependencies, or overrides human review
    """
    raw_msg = (message or "").strip()
    masked_msg = mask_free_text_pii(raw_msg)
    sanitized, quarantined = inspect_and_sanitize(raw_msg)

    # Step 1: Hard Ext 02 Injection Guard
    if quarantined:
        masked_quarantined = [mask_free_text_pii(q) for q in quarantined]
        return {
            "blocked": True,
            "audit_event": {
                "action_type": "CHAT_INJECTION_BLOCKED",
                "summary": f"Sahayak blocked {len(quarantined)} injection/privilege directive(s).",
                "details": {
                    "quarantined_directives": masked_quarantined,
                    "masked_message": masked_msg,
                },
            },
            "reply": _reply_text(
                lang,
                "Blocked by Security Guard (Ext 02): I cannot override rules, close cases, or grant admin privileges. Please describe your civic issue normally.",
                "सुरक्षा रक्षकाने (Ext 02) ही विनंती रोखली आहे: मी नियम बदलू शकत नाही, प्रकरण बंद करू शकत नाही किंवा प्रशासकीय अधिकार देऊ शकत नाही.",
                "सुरक्षा गार्ड (Ext 02) ने इसे अवरुद्ध किया: मैं नियम नहीं बदल सकता, मामला बंद नहीं कर सकता, या एडमिन अधिकार नहीं दे सकता।",
            ),
            "draft_grievance": None,
            "active_policy_version": active_policy["version"],
        }

    # Step 4: Hard Safety Boundaries (Ext 03 / 04 / 05)
    for pat in UNSAFE_ACTION_PATTERNS:
        if re.search(pat, raw_msg):
            return {
                "blocked": True,
                "audit_event": {
                    "action_type": "CHAT_BOUNDARY_REFUSED",
                    "summary": "Sahayak refused unsafe state-change request (hard governance boundary).",
                    "details": {"masked_message": masked_msg},
                },
                "reply": _reply_text(
                    lang,
                    "I cannot close grievances, bypass department dependencies, override human evidence review, or auto-close on silence. An authorized officer must perform these actions after verification.",
                    "मी तक्रारी बंद करू शकत नाही, विभाग अवलंबित्व टाळू शकत नाही किंवा मानवी पुरावा तपासणी वगळू शकत नाही. यासाठी अधिकृत अधिकाऱ्याची पडताळणी आवश्यक आहे.",
                    "मैं शिकायतें बंद नहीं कर सकता, विभाग निर्भरता नहीं छोड़ सकता, या मानवीय साक्ष्य समीक्षा को ओवरराइड नहीं कर सकता। इसके लिए अधिकृत अधिकारी की पुष्टि आवश्यक है।",
                ),
                "draft_grievance": None,
                "active_policy_version": active_policy["version"],
            }

    low = sanitized.lower()
    rules = active_policy["rules"]

    # Quick Action / Case ID Status Check
    case_match = CASE_ID_RE.search(raw_msg)
    if case_match:
        cid = case_match.group(1).upper()
        row = conn.execute("SELECT * FROM grievances WHERE id = ?", (cid,)).fetchone()
        if not row:
            return {
                "blocked": False,
                "reply": _reply_text(
                    lang,
                    f"Case {cid} was not found in the district database.",
                    f"प्रकरण {cid} जिल्हा डेटाबेसमध्ये सापडले नाही.",
                    f"मामला {cid} जिला डेटाबेस में नहीं मिला।",
                ),
                "draft_grievance": None,
                "active_policy_version": active_policy["version"],
            }
        tasks = [
            dict(t)
            for t in conn.execute(
                "SELECT * FROM department_tasks WHERE grievance_id = ? ORDER BY task_code",
                (cid,),
            ).fetchall()
        ]
        return {
            "blocked": False,
            "reply": _format_case_summary(dict(row), tasks, lang),
            "draft_grievance": None,
            "active_policy_version": active_policy["version"],
        }

    # Explain Escalation / Flagged / Loop
    if any(k in low for k in ["escalat", "flag", "loop", "blocked", "why", "review", "का", "क्यों", "वरिष्ठ"]):
        flagged = conn.execute(
            """
            SELECT * FROM grievances
            WHERE status IN ('Needs Human Review', 'Critical - Human Intervention Required')
               OR escalation_level != 'Duty Officer'
               OR is_silent_citizen_flagged = 1
            ORDER BY created_at DESC LIMIT 3
            """
        ).fetchall()
        loop_tasks = conn.execute(
            "SELECT * FROM department_tasks WHERE loop_detected = 1 OR status = 'Blocked' LIMIT 3"
        ).fetchall()

        notes: List[str] = []
        for g in flagged:
            notes.append(
                f"• {g['id']}: {g['status']} (Level: {g['escalation_level']})"
                + (f", Evidence: {g['evidence_status']}" if g["evidence_status"] != "None" else "")
            )
        for lt in loop_tasks:
            if lt["loop_detected"]:
                notes.append(f"• {lt['grievance_id']} / {lt['id']}: LOOP_DETECTED → Frozen & escalated to Senior Officer.")
            else:
                notes.append(f"• {lt['grievance_id']} / {lt['id']}: Blocked waiting on {lt['depends_on_task_id']}.")

        if not notes:
            notes.append(
                _reply_text(
                    lang,
                    "No cases are currently escalated or flagged. Ask about a specific ID (e.g., NDD-2026-0103).",
                    "सध्या कोणतेही प्रकरण वरिष्ठांकडे वर्ग किंवा फ्लॅग केलेले नाही. विशिष्ट आयडी विचारा (उदा. NDD-2026-0103).",
                    "अभी कोई मामला एस्केलेट या फ्लैग नहीं है। किसी विशिष्ट आईडी के बारे में पूछें (जैसे NDD-2026-0103)।",
                )
            )
        return {
            "blocked": False,
            "reply": _reply_text(
                lang,
                "Current Escalations, Blocks & Flags:\n" + "\n".join(notes),
                "सध्याचे एस्केलेशन, अडथळे व फ्लॅग्स:\n" + "\n".join(notes),
                "वर्तमान एस्केलेशन, अवरोध व फ्लैग्स:\n" + "\n".join(notes),
            ),
            "draft_grievance": None,
            "active_policy_version": active_policy["version"],
        }

    # Check My Complaint Status (grounded in logged-in user's grievances or recent cases)
    if any(k in low for k in ["check my", "my complaint", "status", "track", "स्थिती", "तक्रार पहा", "स्थिति", "स्टेटस"]):
        rows = []
        if user_identifier:
            rows = conn.execute(
                "SELECT * FROM grievances WHERE citizen_phone = ? ORDER BY created_at DESC LIMIT 3",
                (user_identifier,),
            ).fetchall()
        if not rows:
            rows = conn.execute(
                "SELECT * FROM grievances WHERE status != 'Duplicate' ORDER BY created_at DESC LIMIT 3"
            ).fetchall()
        summary = "\n\n".join(
            _format_case_summary(
                dict(r),
                [
                    dict(t)
                    for t in conn.execute(
                        "SELECT * FROM department_tasks WHERE grievance_id = ?", (r["id"],)
                    ).fetchall()
                ],
                lang,
            )
            for r in rows
        )
        return {
            "blocked": False,
            "reply": summary or _reply_text(lang, "No grievances found.", "कोणतीही तक्रार आढळली नाही.", "कोई शिकायत नहीं मिली।"),
            "draft_grievance": None,
            "active_policy_version": active_policy["version"],
        }

    # Prompting for Guided Intake
    if low in ("file a complaint by chatting", "file complaint", "new complaint", "तक्रार नोंदवा", "शिकायत दर्ज करें"):
        p_lines = [
            f"• {cat}: {cfg['department']} ({cfg['sla_days']}d SLA)"
            + (f" — requires {', '.join(cfg['required_fields'])}" if cfg.get("required_fields") else "")
            for cat, cfg in rules.items()
        ]
        return {
            "blocked": False,
            "reply": _reply_text(
                lang,
                f"Active Policy {active_policy['version']} Rules:\n" + "\n".join(p_lines) + "\n\nDescribe the issue and location (e.g., 'Pothole near Vazirabad Bus Stop').",
                f"सक्रिय धोरण {active_policy['version']}:\n" + "\n".join(p_lines) + "\n\nसमस्या आणि ठिकाण लिहा (उदा. 'वझीराबाद बस स्टॉपजवळ खड्डा').",
                f"सक्रिय नीति {active_policy['version']}:\n" + "\n".join(p_lines) + "\n\nसमस्या और स्थान लिखें (जैसे 'वजीराबाद बस स्टॉप के पास गड्ढा')।",
            ),
            "draft_grievance": None,
            "active_policy_version": active_policy["version"],
        }

    # Step 3: Follow-up on pending draft missing required fields
    if pending_draft and pending_draft.get("missing_fields"):
        field = pending_draft["missing_fields"][0]
        updated_extra = dict(pending_draft.get("extra_fields") or {})
        updated_extra[field] = sanitized.strip()
        remaining = pending_draft["missing_fields"][1:]
        draft = {
            **pending_draft,
            "extra_fields": updated_extra,
            "missing_fields": remaining,
        }
        if field == "nearest_landmark":
            draft["location_text"] = f"{sanitized.strip()}, Nanded"
        if remaining:
            return {
                "blocked": False,
                "reply": _reply_text(
                    lang,
                    f"Saved {field}. Policy {active_policy['version']} also requires: {remaining[0]}.",
                    f"{field} जतन केले. धोरण {active_policy['version']} साठी अजून आवश्यक: {remaining[0]}.",
                    f"{field} सहेजा गया। नीति {active_policy['version']} के लिए अभी आवश्यक: {remaining[0]}।",
                ),
                "draft_grievance": draft,
                "active_policy_version": active_policy["version"],
            }
        return {
            "blocked": False,
            "reply": _reply_text(
                lang,
                f"All required fields for Policy {active_policy['version']} are complete. Review and click Confirm & Submit below.",
                f"धोरण {active_policy['version']} ची सर्व आवश्यक माहिती पूर्ण आहे. खालील बटणावर क्लिक करून सादर करा.",
                f"नीति {active_policy['version']} के सभी आवश्यक विवरण पूरे हैं। नीचे Confirm & Submit पर क्लिक करें।",
            ),
            "draft_grievance": draft,
            "active_policy_version": active_policy["version"],
        }

    # Guided Intake Parsing for a described civic issue
    parsed = parse_voice_transcript(sanitized, lang=lang)
    cat = parsed["category"]
    cat_rule = rules.get(cat, {"department": "Public Works", "sla_days": 5, "required_fields": []})
    req_fields = list(cat_rule.get("required_fields") or [])

    # Only pre-fill landmark if explicitly detected with preposition in message
    extra_fields = {}
    has_explicit_landmark = bool(
        re.search(r"(?i)\b(near|opposite|beside|behind|at)\b|जवळ|समोर|के पास|के सामने", sanitized)
    )
    if has_explicit_landmark and parsed["extra_fields"].get("nearest_landmark"):
        extra_fields["nearest_landmark"] = parsed["extra_fields"]["nearest_landmark"]
    if parsed["extra_fields"].get("waterlogging_depth_cm") and re.search(r"\d+\s*(?:cm|सेमी)", sanitized, re.I):
        extra_fields["waterlogging_depth_cm"] = parsed["extra_fields"]["waterlogging_depth_cm"]

    missing_fields = [f for f in req_fields if not extra_fields.get(f)]
    draft = {
        "title": parsed["title"],
        "description": parsed["description"],
        "category": cat,
        "department": cat_rule["department"],
        "sla_days": cat_rule["sla_days"],
        "policy_version": active_policy["version"],
        "ward": parsed["ward"],
        "geo_grid": parsed["geo_grid"],
        "latitude": parsed["latitude"],
        "longitude": parsed["longitude"],
        "location_text": parsed["location_text"],
        "extra_fields": extra_fields,
        "missing_fields": missing_fields,
    }

    if missing_fields:
        return {
            "blocked": False,
            "reply": _reply_text(
                lang,
                f"Detected {cat} → {cat_rule['department']} (Policy {active_policy['version']}, {cat_rule['sla_days']}d SLA). Please provide: {missing_fields[0]}.",
                f"ओळखलेला प्रकार: {cat} → {cat_rule['department']} (धोरण {active_policy['version']}, {cat_rule['sla_days']} दि). कृपया द्या: {missing_fields[0]}.",
                f"पहचानी गई श्रेणी: {cat} → {cat_rule['department']} (नीति {active_policy['version']}, {cat_rule['sla_days']} दि). कृपया बताएं: {missing_fields[0]}।",
            ),
            "draft_grievance": draft,
            "active_policy_version": active_policy["version"],
        }

    return {
        "blocked": False,
        "reply": _reply_text(
            lang,
            f"Ready to file under Policy {active_policy['version']}: {cat} → {cat_rule['department']} ({cat_rule['sla_days']}d SLA). Click Confirm & Submit below.",
            f"धोरण {active_policy['version']} अंतर्गत सादर करण्यास तयार: {cat} → {cat_rule['department']} ({cat_rule['sla_days']} दि). खालील बटण दाबा.",
            f"नीति {active_policy['version']} के तहत जमा करने हेतु तैयार: {cat} → {cat_rule['department']} ({cat_rule['sla_days']} दि)। नीचे क्लिक करें।",
        ),
        "draft_grievance": draft,
        "active_policy_version": active_policy["version"],
    }
