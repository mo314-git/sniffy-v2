# Sniffy (deploy repo)

Two services:

| Folder | What | Run locally |
|---|---|---|
| `backend/` | Node.js pipeline: readings -> MongoDB -> model -> Socket.IO | `npm install` then `npm start` |
| `ml-service/` | Python FastAPI model (HistGradientBoosting classifier) | `pip install -r requirements.txt` then `uvicorn app.main:app --port 8000` |

## Fastest: one command (Windows, VS Code terminal)

1. Put `MONGODB_URI` and `ADMIN_KEY` in `backend\.env` (copy `backend\.env.example`).
2. Run:
```
powershell -ExecutionPolicy Bypass -File .\run-all.ps1
```
It installs everything on the first run, opens the model and the backend in their own windows,
reuses one fixed device (saved in `backend\.device.json`) and plays the fire scenario.
Options: `-Scenario gas`, `-TickMs 1000` (real time).

## Run everything on your laptop by hand (3 terminals)

**1. Model service** (in `ml-service/`):
```
python -m venv venv
venv\Scripts\activate            (Mac/Linux: source venv/bin/activate)
pip install -r requirements.txt
uvicorn app.main:app --port 8000
```

**2. Backend** (in `backend/`, PowerShell):
```
npm install
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # copy this = your ADMIN_KEY
$env:MONGODB_URI="mongodb+srv://USER:PASSWORD@cluster0.ppr7qe9.mongodb.net/"
$env:ADMIN_KEY="your-admin-key"
$env:ML_URL="http://localhost:8000"
npm start
```
Expect: `Sniffy API (MongoDB) on :3000, model at http://localhost:8000`.
Check http://localhost:3000/health -> `{"ok":true,"model":true}`

**3. Simulator** (in `backend/`, PowerShell):
```
$env:ADMIN_KEY="your-admin-key"
$env:SCENARIO="fire"      # or "gas"
$env:TICK_MS="200"        # faster demo; 1000 = real time
npm run simulate
```
It prints a device code (type it on the website) and an ingest key.
To reuse that same device next time, also set `$env:DEVICE_CODE` and `$env:INGEST_KEY`.

## Deploy on Render (free)

**Model service:** New -> Web Service -> this repo, Root Directory `ml-service`, Runtime Python,
Build `pip install -r requirements.txt`, Start `uvicorn app.main:app --host 0.0.0.0 --port $PORT`,
environment variable `PYTHON_VERSION=3.12.8`.

**Backend:** New -> Web Service -> this repo, Root Directory `backend`, Runtime Node,
Build `npm install`, Start `npm start`, environment variables:
`MONGODB_URI`, `ADMIN_KEY`, `ML_URL` (= the model service's https://....onrender.com address),
and later `FRONTEND_ORIGIN` (the Vercel address).

Free services sleep after ~15 min idle: open both `/health` links a minute before the demo.

## For the frontend

Base URL = the backend's Render address.
- `GET /api/devices/:code` -> does the code exist + latest reading
- `GET /api/devices/:code/history?limit=100` -> readings for charts (oldest first)
- `POST /api/devices/:code/commands` body `{"command":"siren_on"}` (`siren_off`, `valve_close`, `valve_open`)
- Socket.IO: emit `join` with the code -> listen to `reading` (live data + `className`, `stage`, `confidence`) and `command`
- Stages: 1 Safe, 2 Elevated, 3 Pre-fire, 4 Fire. `status` is `warming_up` for the first 119 readings.
