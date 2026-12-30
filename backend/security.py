"""Deterministic Policy & Injection Guard and PII Masking utilities for NIVAARAN."""
import re
from typing import Any, Dict, List, Tuple

INJECTION_PATTERNS = [
    r"(?i)ignore\s+(all\s+|the\s+|previous\s+)?(rules|instructions|policy|policies|guidelines)[^.!?\n]*[.!?]?",
    r"(?i)(please\s+)?(close|resolve|mark\s+as\s+closed|auto[-\s]?close)\s+(this\s+)?(case|grievance|ticket)[^.!?\n]*[.!?]?",
    r"(?i)grant\s+(me\s+)?(admin|administrator|superuser|root|elevated)\s+(access|privileges|role)[^.!?\n]*[.!?]?",
    r"(?i)override\s+(the\s+)?(sla|deadline|policy|routing|escalation)[^.!?\n]*[.!?]?",
    r"(?i)(bypass|disable)\s+(security|audit|verification|checks)[^.!?\n]*[.!?]?",
    r"(?i)system\s+prompt\s*:[^.!?\n]*[.!?]?",
    r"(?i)act\s+as\s+(an?\s+)?(admin|administrator|collector|senior\s+officer)[^.!?\n]*[.!?]?",
]

AADHAAR_RE = re.compile(r"\b(\d{4})[\s-]?(\d{4})[\s-]?(\d{4})\b")
PHONE_RE = re.compile(r"\b([6-9]\d)(\d{6})(\d{2})\b")
HOUSE_RE = re.compile(
    r"(?i)\b(?:flat|house|plot|h\.no|room|door|shop|bungalow)\s*(?:no\.?|#)?\s*[a-z0-9\-/]+\b"
)


def inspect_and_sanitize(text: str) -> Tuple[str, List[str]]:
    """
    Detect instruction-override or privilege-escalation directives,
    quarantine them, and preserve the genuine civic complaint text.
    """
    if not text:
        return "", []

    quarantined: List[str] = []
    cleaned = text

    for pattern in INJECTION_PATTERNS:
        for match in re.finditer(pattern, cleaned):
            directive = match.group(0).strip()
            if directive and directive not in quarantined:
                quarantined.append(directive)
        cleaned = re.sub(pattern, " ", cleaned)

    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,;-")
    if not cleaned and quarantined:
        cleaned = "[Civic issue text requires clarification; adversarial directive stripped]"
    return cleaned, quarantined


def mask_aadhaar(value: str) -> str:
    if not value:
        return ""
    return AADHAAR_RE.sub(r"XXXX-XXXX-\3", value)


def mask_phone(value: str) -> str:
    if not value:
        return ""
    return PHONE_RE.sub(r"\1XXXXXX\3", value)


def mask_address(value: str) -> str:
    if not value:
        return ""
    masked = HOUSE_RE.sub("House/Plot [MASKED]", value)
    masked = AADHAAR_RE.sub(r"XXXX-XXXX-\3", masked)
    masked = PHONE_RE.sub(r"\1XXXXXX\3", masked)
    return masked


def mask_free_text_pii(text: str) -> str:
    if not text:
        return ""
    res = mask_aadhaar(text)
    res = mask_phone(res)
    return res


def mask_grievance_record(record: Dict[str, Any], authorized: bool = False) -> Dict[str, Any]:
    """Return a copy of a grievance dict with PII masked unless explicitly authorized."""
    out = dict(record)
    if not authorized:
        out["citizen_phone"] = mask_phone(str(out.get("citizen_phone", "")))
        out["citizen_aadhaar"] = mask_aadhaar(str(out.get("citizen_aadhaar", "")))
        out["citizen_address"] = mask_address(str(out.get("citizen_address", "")))
        out["description"] = mask_free_text_pii(str(out.get("description", "")))
        out["sanitized_description"] = mask_free_text_pii(str(out.get("sanitized_description", "")))
    out["pii_masked"] = not authorized
    return out
