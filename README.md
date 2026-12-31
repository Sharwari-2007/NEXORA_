# NIVAARAN | निवारण — Unified District Grievance & Civic Accountability Portal (Nanded District Administration)

Full-stack civic grievance redressal portal built for **HackFusion 4.0**, implementing **all 7 governance extensions** with a GIGW 3.0 / UX4G compliant interface, FastAPI + SQLite (`nivaaran.db`) backend, Pillow image forensics, `idb-keyval` offline-first queue, and `openpyxl` multi-sheet `.xlsx` audit export.

---

## Project Structure

- `backend/` — FastAPI (`uvicorn`), SQLite (`nivaaran.db`), `openpyxl` Excel export, `Pillow` dHash/EXIF forensics, deterministic Policy & Injection Guard.
- `frontend/` — React 18, Vite 5, Tailwind CSS, `lucide-react`, `idb-keyval`.

---

## Run Locally (Windows PowerShell)

### 1. Start Backend (`http://127.0.0.1:8000`)

```powershell
cd backend
pip install -r requirements.txt
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

### 2. Start Frontend (`http://localhost:5173`)

Open a second PowerShell terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` in your browser. Realistic Nanded District cases are pre-seeded automatically on startup so all 7 Demo Checks can be executed immediately.

---

## Deploy to Production

### Backend (Render / Railway)
- Root directory: `backend`
- Build command: `pip install -r requirements.txt`
- Start command: `uvicorn main:app --host 0.0.0.0 --port $PORT`

### Frontend (Vercel)
- Root directory: `frontend`
- Build command: `npm run build`
- Output directory: `dist`
- Environment variable: `VITE_API_BASE_URL=https://<your-backend-url>`
### Quick Demo Credentials Reference 
Field Officer Login: Email officer.nanded@mah.gov.in · Password officer.nanded1234

District Admin Login: Email admin.nanded@mah.gov.in · Password admin.nanded1234

Gmail / Wrong Password Test: Trying test@gmail.com or any password other than <username>1234 will be blocked immediately.
### deployed link of our prototype NIVARAAN
nexora-two-psi-26.vercel.app
