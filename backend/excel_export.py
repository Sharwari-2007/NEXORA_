"""Multi-sheet Excel (.xlsx) audit workbook generator using openpyxl."""
import io
import json
import sqlite3
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

from security import mask_grievance_record


def build_audit_workbook(conn: sqlite3.Connection, mask_pii: bool = True) -> bytes:
    wb = Workbook()

    header_fill = PatternFill(start_color="0B2C5F", end_color="0B2C5F", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True, size=11)

    def style_sheet(ws, headers):
        ws.append(headers)
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal="left", vertical="center")
        ws.freeze_panes = "A2"

    # Sheet 1: Grievances
    ws1 = wb.active
    ws1.title = "Grievances"
    g_headers = [
        "Grievance ID",
        "Title",
        "Category",
        "Department",
        "Ward",
        "Geo Grid",
        "Status",
        "Escalation Level",
        "Assigned Officer",
        "Policy Version",
        "SLA Days",
        "Created At",
        "Deadline At",
        "Closed At",
        "Reopened Count",
        "Parent Incident",
        "Evidence Status",
        "Citizen Name",
        "Citizen Phone (Masked)",
        "Citizen Aadhaar (Masked)",
        "Sanitized Description",
    ]
    style_sheet(ws1, g_headers)

    rows = conn.execute("SELECT * FROM grievances ORDER BY created_at DESC").fetchall()
    for r in rows:
        rec = mask_grievance_record(dict(r), authorized=not mask_pii)
        ws1.append([
            rec["id"],
            rec["title"],
            rec["category"],
            rec["department"],
            rec["ward"],
            rec["geo_grid"],
            rec["status"],
            rec["escalation_level"],
            rec["assigned_officer"],
            rec["policy_version_applied"],
            rec["sla_days"],
            rec["created_at"],
            rec["deadline_at"],
            rec["closed_at"] or "",
            rec["reopened_count"],
            rec["parent_incident_id"] or "",
            rec["evidence_status"],
            rec["citizen_name"],
            rec["citizen_phone"],
            rec["citizen_aadhaar"],
            rec["sanitized_description"],
        ])

    # Sheet 2: Department_Tasks
    ws2 = wb.create_sheet("Department_Tasks")
    t_headers = [
        "Task ID",
        "Grievance ID",
        "Code",
        "Title",
        "Department",
        "Status",
        "Depends On",
        "Loop Detected",
        "Assigned To",
        "Transfer Count",
        "Updated At",
    ]
    style_sheet(ws2, t_headers)
    t_rows = conn.execute("SELECT * FROM department_tasks ORDER BY grievance_id, task_code").fetchall()
    for t in t_rows:
        transfers = json.loads(t["transfer_history_json"] or "[]")
        ws2.append([
            t["id"],
            t["grievance_id"],
            t["task_code"],
            t["title"],
            t["department"],
            t["status"],
            t["depends_on_task_id"] or "",
            "YES" if t["loop_detected"] else "NO",
            t["assigned_to"],
            len(transfers),
            t["updated_at"],
        ])

    # Sheet 3: Policy_Versions
    ws3 = wb.create_sheet("Policy_Versions")
    p_headers = ["Version", "Is Active", "Description", "Applied At", "Applied By", "Rules JSON"]
    style_sheet(ws3, p_headers)
    p_rows = conn.execute("SELECT * FROM policy_versions ORDER BY version").fetchall()
    for p in p_rows:
        ws3.append([
            p["version"],
            "ACTIVE" if p["is_active"] else "INACTIVE",
            p["description"],
            p["applied_at"] or "",
            p["applied_by"] or "",
            p["rules_json"],
        ])

    # Sheet 4: Audit_Security_Logs
    ws4 = wb.create_sheet("Audit_Security_Logs")
    a_headers = ["Log ID", "Timestamp", "Actor", "Action Type", "Grievance ID", "Summary", "Details JSON"]
    style_sheet(ws4, a_headers)
    a_rows = conn.execute("SELECT * FROM audit_security_logs ORDER BY id DESC").fetchall()
    for a in a_rows:
        ws4.append([
            a["id"],
            a["timestamp"],
            a["actor"],
            a["action_type"],
            a["grievance_id"] or "",
            a["summary"],
            a["details_json"],
        ])

    # Auto-fit column widths reasonably
    for ws in [ws1, ws2, ws3, ws4]:
        for col in ws.columns:
            max_len = max((len(str(cell.value or "")) for cell in col), default=10)
            ws.column_dimensions[col[0].column_letter].width = min(max(max_len + 3, 14), 48)

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()
