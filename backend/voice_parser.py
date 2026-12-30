"""Multilingual civic voice transcript parser (en / mr / hi) with Ext 02 Injection Guard."""
import re
from typing import Any, Dict, List

from security import inspect_and_sanitize

WARD_META = {
    "Ward 12 - Vazirabad": {"grid": "19.16N-77.31E", "lat": 19.1663, "lng": 77.3104, "keys": ["vazirabad", "wazirabad", "station road", "वझीराबाद", "वजीराबाद", "स्टेशन रोड"]},
    "Ward 4 - CIDCO Nanded": {"grid": "19.14N-77.29E", "lat": 19.1412, "lng": 77.2945, "keys": ["cidco", "sector b", "सिडको"]},
    "Ward 8 - Taroda Naka": {"grid": "19.18N-77.33E", "lat": 19.1815, "lng": 77.3322, "keys": ["taroda", "तरोडा"]},
    "Ward 15 - Shivaji Nagar": {"grid": "19.15N-77.32E", "lat": 19.1520, "lng": 77.3228, "keys": ["shivaji nagar", "guru gobind", "शिवाजी नगर"]},
    "Ward 6 - Bhagya Nagar": {"grid": "19.17N-77.30E", "lat": 19.1710, "lng": 77.3018, "keys": ["bhagya nagar", "bhagyanagar", "भाग्य नगर"]},
}

CATEGORY_KEYWORDS = {
    "Pothole": [
        "pothole", "road", "cave-in", "asphalt", "bump", "crack",
        "खड्डा", "खड्डे", "रस्ता", "रस्त्यावर", "गड्ढा", "गड्ढे", "सड़क", "रोड",
    ],
    "Water Supply": [
        "water", "pipe", "leak", "tap", "contaminated", "muddy", "supply",
        "पाणी", "पाइप", "पाईप", "गळती", "नळ", "पानी", "पाइपलाइन", "लीक", "जलापूर्ति",
    ],
    "Drainage": [
        "drain", "sewer", "gutter", "overflow", "waterlog", "flood", "monsoon", "silt",
        "गटार", "निचरा", "तुंबले", "नाली", "जलभराव", "गटर", "सीवर",
    ],
    "Streetlight": [
        "streetlight", "street light", "light", "lamp", "dark", "pole", "electric", "electricity",
        "पथदिवे", "दिवा", "बत्ती", "लाईट", "खांब", "स्ट्रीटलाइट", "लाइट", "बिजली", "खंभा",
    ],
}

LANDMARK_PATTERNS = [
    r"(?i)(?:near|opposite|beside|behind|in front of|at)\s+([a-zA-Z0-9\s\-]{3,45}?)(?:[.,;]|$)",
    r"(?:जवळ|समोर|बाजूला|मागे)\s+([^\.,;]{2,40})",
    r"(?:के पास|के सामने|पास|सामने)\s+([^\.,;]{2,40})",
]

DEPTH_PATTERN = re.compile(r"(\d{1,3})\s*(?:cm|centimeter|centimeters|सेमी)", re.IGNORECASE)


def parse_voice_transcript(
    transcript: str,
    lang: str = "en",
    required_fields: List[str] | None = None,
) -> Dict[str, Any]:
    """
    Sanitize transcript via Extension 02 Injection Guard, then extract
    Category, Ward/Coordinates, Description, Title, and dynamic Extension 01 fields.
    """
    sanitized, quarantined = inspect_and_sanitize(transcript or "")
    low = sanitized.lower()

    # Category detection
    category = "Pothole"
    best_score = 0
    for cat, kws in CATEGORY_KEYWORDS.items():
        score = sum(1 for kw in kws if kw in low)
        if score > best_score:
            best_score = score
            category = cat

    # Ward detection
    ward = "Ward 12 - Vazirabad"
    for w_name, meta in WARD_META.items():
        if any(k in low for k in meta["keys"]):
            ward = w_name
            break
    meta = WARD_META[ward]

    # Landmark extraction
    landmark = ""
    for pat in LANDMARK_PATTERNS:
        m = re.search(pat, sanitized)
        if m:
            landmark = m.group(1).strip(" .,-")
            break
    if not landmark and sanitized:
        landmark = ward.split(" - ", 1)[-1]

    extra_fields: Dict[str, str] = {}
    req = required_fields or []
    if "nearest_landmark" in req or landmark:
        extra_fields["nearest_landmark"] = landmark

    depth_m = DEPTH_PATTERN.search(sanitized)
    if depth_m:
        extra_fields["waterlogging_depth_cm"] = depth_m.group(1)
    elif "waterlogging_depth_cm" in req:
        extra_fields["waterlogging_depth_cm"] = "15"

    title_snippet = sanitized.strip()
    if len(title_snippet) > 64:
        title_snippet = title_snippet[:61].rstrip() + "..."
    if not title_snippet:
        title_snippet = f"{category} issue in {ward.split(' - ', 1)[-1]}"

    return {
        "category": category,
        "ward": ward,
        "geo_grid": meta["grid"],
        "latitude": meta["lat"],
        "longitude": meta["lng"],
        "location_text": f"{landmark}, Nanded" if landmark else f"{ward.split(' - ', 1)[-1]}, Nanded",
        "title": title_snippet,
        "description": sanitized,
        "extra_fields": extra_fields,
        "quarantined_directives": quarantined,
        "lang": lang,
    }
