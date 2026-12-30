"""Automated Verification Test for Unified Auto-Merge Duplicate Complaint Pipeline."""
import json
import os
import sys

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, BACKEND_DIR)

from database import get_conn, init_db
from main import (
    GrievanceCreate,
    close_grievance,
    create_grievance,
)
from auth import create_session_token


def run_tests():
    init_db()
    admin_tok = f"Bearer {create_session_token('admin.nanded@mah.gov.in', 'ad***@mah.gov.in', 'admin', 'email')}"

    # 1. Submit Master Complaint from reporter_1
    res_a = create_grievance(
        GrievanceCreate(
            title="Choked drainage chamber overflowing Bhagya Nagar lane 9",
            description="Stormwater drain chamber overflowing outside lane 9 medical store since morning.",
            category="Drainage",
            ward="Ward 6 - Bhagya Nagar",
            geo_grid="19.17N-77.30E",
            location_text="Lane 9, Bhagya Nagar, Nanded",
            citizen_name="Citizen Alpha",
            citizen_phone="9800000001",
            reporter_id="reporter_alpha_001",
        )
    )
    assert res_a["report_count"] == 1
    assert res_a["status"] == "Open"

    # 2. Submit Duplicate Complaint from reporter_2 within 48h -> MUST merge into res_a
    res_b = create_grievance(
        GrievanceCreate(
            title="Drainage chamber overflow at Bhagya Nagar lane 9",
            description="Foul water overflowing from choked stormwater drain near lane 9 medical store.",
            category="Drainage",
            ward="Ward 6 - Bhagya Nagar",
            geo_grid="19.17N-77.30E",
            location_text="Lane 9, Bhagya Nagar, Nanded",
            citizen_name="Citizen Beta",
            citizen_phone="9800000002",
            reporter_id="reporter_beta_002",
        )
    )

    assert res_b["id"] == res_a["id"], f"Expected merge into {res_a['id']}, got separate {res_b['id']}"
    assert res_b["merged_into_master"] is True
    assert res_b["report_count"] == 2, f"Expected report_count=2, got {res_b['report_count']}"
    assert res_b["priority_score"] >= 2
    assert any(r["reporter_id"] == "reporter_beta_002" for r in res_b["reporters"])

    # 3. Verify immutable PII-free AI_MERGE_ENGINE audit record
    conn = get_conn()
    log_row = conn.execute(
        """
        SELECT * FROM audit_security_logs
        WHERE actor = 'AI_MERGE_ENGINE'
          AND action_type = 'DUPLICATE_MERGED_INTO_MASTER'
          AND grievance_id = ?
        ORDER BY id DESC LIMIT 1
        """,
        (res_a["id"],),
    ).fetchone()
    assert log_row is not None, "Missing DUPLICATE_MERGED_INTO_MASTER audit record"
    details = json.loads(log_row["details_json"])
    assert details["caseId"] == res_a["id"]
    assert details["totalCombinedReports"] == 2
    assert "9800000002" not in log_row["details_json"]
    assert "Citizen Beta" not in log_row["details_json"]

    # 4. Close the single combined master ticket
    close_grievance(res_a["id"], authorization=admin_tok)
    closed_row = conn.execute("SELECT status, closed_at FROM grievances WHERE id = ?", (res_a["id"],)).fetchone()
    assert closed_row["status"] == "Closed" and closed_row["closed_at"]

    # Cleanup synthetic test row & logs so demo DB stays spotless
    conn.execute("DELETE FROM grievances WHERE id = ?", (res_a["id"],))
    conn.execute("DELETE FROM audit_security_logs WHERE grievance_id = ?", (res_a["id"],))
    conn.commit()
    conn.close()

    print(f"MASTER TICKET: {res_a['id']} (report_count: 1 -> {res_b['report_count']}, priority: {res_b['priority_score']})")
    print("ALL UNIFIED AUTO-MERGE TESTS PASSED!")


if __name__ == "__main__":
    run_tests()
