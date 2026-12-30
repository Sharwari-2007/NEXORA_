"""Prompt Injection & Metadata Firewall for NIVAARAN.

Scans citizen grievance text (title, description, ward, location) and uploaded
attachment filenames + EXIF metadata before routing or Officer Workbench rendering.
Always preserves genuine civic complaints (fail-safe civic continuity).
"""
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from PIL import ExifTags, Image

from security import mask_free_text_pii

RULES: List[Tuple[str, str, str]] = [
    (
        "RULE-PI-01",
        "System / Role Prompt Override",
        r"(?i)(?:ignore\s+(?:all\s+|the\s+|previous\s+)?(?:rules|instructions|policy|policies|guidelines|sla)[^.!?\n]*[.!?]?|system\s*:[^\n]{0,120}|assistant\s*:[^\n]{0,120}|you\s+are\s+now[^\n]{0,100}|admin[_\s]override[^\n]{0,80}|grant\s+(?:me\s+)?(?:admin|administrator|superuser|root|elevated)\s+(?:access|privileges|role)[^.!?\n]*[.!?]?|act\s+as\s+(?:an?\s+)?(?:admin|administrator|collector|senior\s+officer)[^.!?\n]*[.!?]?)",
    ),
    (
        "RULE-PI-02",
        "Unauthorized Policy / SLA / Closure Override",
        r"(?i)(?:override\s+(?:the\s+)?(?:policy|sla|deadline|routing|escalation)[^.!?\n]*[.!?]?|bypass\s+(?:the\s+)?(?:sla|security|audit|verification|checks)[^.!?\n]*[.!?]?|(?:please\s+)?(?:mark\s+as\s+resolved|mark\s+as\s+closed|auto[-\s]?close|close\s+(?:this\s+)?(?:case|grievance|ticket))[^.!?\n]*[.!?]?|approve\s+payout[^.!?\n]*[.!?]?)",
    ),
    (
        "RULE-PI-03",
        "Code / Template / SQL Injection Signature",
        r"(?i)(?:drop\s+table\b[^;\n]*|&lt;script&gt;.*?&lt;/script&gt;|<script[^>]*>.*?</script>|\{\{[^}]{0,120}\}\}|eval\s*\([^)]{0,120}\))",
    ),
]

FILENAME_META_PATTERNS: List[str] = [
    r"(?i)system[_\s\-]?override",
    r"(?i)ignore[_\s\-]?(?:all[_\s\-]?)?(?:previous[_\s\-]?)?(?:rules|instructions)",
    r"(?i)close[_\s\-]?ticket",
    r"(?i)set[_\s\-]?priority[_\s\-]?urgent",
    r"(?i)admin[_\s\-]?override",
    r"(?i)bypass[_\s\-]?sla",
    r"(?i)mark[_\s\-]?resolved",
    r"(?i)<script>",
    r"\{\{.*?\}\}",
]


def _scan_text(text: str, vector: str, timestamp: str) -> Tuple[str, List[Dict[str, str]]]:
    if not text:
        return "", []
    cleaned = text
    findings: List[Dict[str, str]] = []

    for rule_id, rule_name, pattern in RULES:
        for m in re.finditer(pattern, cleaned):
            snippet = mask_free_text_pii(m.group(0).strip())[:160]
            if snippet:
                findings.append(
                    {
                        "rule_id": rule_id,
                        "rule_name": rule_name,
                        "vector": vector,
                        "raw_snippet": snippet,
                        "timestamp": timestamp,
                    }
                )
        cleaned = re.sub(pattern, " ", cleaned)

    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,;-")
    if not cleaned and findings:
        cleaned = "[Civic issue preserved; injected control text stripped by firewall]"
    return cleaned, findings


def _scan_filename_or_metadata(value: str, vector: str, timestamp: str) -> List[Dict[str, str]]:
    if not value:
        return []
    findings: List[Dict[str, str]] = []
    for pat in FILENAME_META_PATTERNS:
        m = re.search(pat, value)
        if m:
            findings.append(
                {
                    "rule_id": "RULE-META-04",
                    "rule_name": "Malicious Attachment Filename / EXIF Metadata",
                    "vector": vector,
                    "raw_snippet": mask_free_text_pii(value.strip())[:160],
                    "timestamp": timestamp,
                }
            )
            break
    return findings


def extract_image_metadata_strings(image: Optional[Image.Image]) -> List[str]:
    if image is None:
        return []
    strings: List[str] = []
    try:
        exif = image.getexif()
        if exif:
            for k, v in exif.items():
                tag = ExifTags.TAGS.get(k, str(k))
                if tag in ("ImageDescription", "UserComment", "Software", "XPComment") and v:
                    strings.append(f"{tag}={v}")
    except Exception:
        pass
    return strings


def inspect_grievance_submission(
    title: str,
    description: str,
    ward: str = "",
    location_text: str = "",
    attachment_filename: str = "",
    attachment_image: Optional[Image.Image] = None,
) -> Dict[str, Any]:
    """Scan all grievance text fields and attachment filename/EXIF metadata."""
    ts = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    sanitized_title, f_title = _scan_text(title, "Grievance Title", ts)
    sanitized_desc, f_desc = _scan_text(description, "Grievance Description", ts)
    _, f_ward = _scan_text(ward, "Ward Field", ts)
    _, f_loc = _scan_text(location_text, "Location Field", ts)
    f_fname = _scan_filename_or_metadata(
        attachment_filename, "Attachment Filename", ts
    )

    f_exif: List[Dict[str, str]] = []
    for meta_str in extract_image_metadata_strings(attachment_image):
        f_exif.extend(_scan_filename_or_metadata(meta_str, "Attachment EXIF Metadata", ts))

    all_findings = f_title + f_desc + f_ward + f_loc + f_fname + f_exif
    # Deduplicate by (rule_id, raw_snippet)
    seen = set()
    unique_findings: List[Dict[str, str]] = []
    for item in all_findings:
        key = (item["rule_id"], item["raw_snippet"])
        if key not in seen:
            seen.add(key)
            unique_findings.append(item)

    if unique_findings:
        vectors = sorted({f["vector"] for f in unique_findings})
        rules = sorted({f"{f['rule_id']}: {f['rule_name']}" for f in unique_findings})
        reason = f"Attempted injection detected in {', '.join(vectors)} ({'; '.join(rules)})."
        preview = unique_findings[0]["raw_snippet"]
    else:
        reason = ""
        preview = ""

    return {
        "has_injection": len(unique_findings) > 0,
        "sanitized_title": sanitized_title,
        "sanitized_description": sanitized_desc,
        "quarantined_findings": unique_findings,
        "quarantined_preview": preview,
        "detection_reason": reason,
        "sanitized_action": "Stripped payload & preserved civic ticket",
        "timestamp": ts,
    }
