# Sniffy: gas and fire hazard detection

Sniffy reads gas and particle sensors, sends the readings to a backend, and uses a machine-learning model to classify the air into four stages: **Safe, Elevated, Pre-fire, Fire**. A live dashboard shows the readings and the stage, and can switch a siren and a gas valve.

## Try it now

1. **Start the hardware simulation:** open the Wokwi project → https://wokwi.com/projects/483154395790955521 and press the green ▶ (Start) button. The simulated ESP32 starts sending sensor readings to the live backend.
2. **Open the dashboard:** https://sniffy-production-712a75f3.up.railway.app
3. Type the device code **`e54888b7f8afef75`** and press **Connect**.
4. Watch the values update. The first 120 readings (about one minute) show **calibrating** while the model collects its window, then the stage appears.
5. In Wokwi, turn the **gas** potentiometer to raise TVOC and the **smoke** potentiometer to raise particles, and watch the stage climb. The LEDs and the buzzer show the siren and the gas valve.

Everything runs in the cloud (Railway + MongoDB Atlas), so no local setup is needed to see it work.

## The hardware (Wokwi simulation)

The Wokwi project simulates the device: an ESP32 with a DHT sensor and two potentiometers standing in for the gas (TVOC) and smoke (PM2.5) sensors, plus LEDs and a buzzer for the siren and valve. It sends a reading every 500 ms over Wi-Fi to `POST /api/readings`, shows the stage it gets back, and acts on it locally: a fast threshold check runs on the device itself so the siren never waits for the model.

## How it works

```
 ESP32 / Wokwi sim ──POST /api/readings──▶  Backend (Node.js, Express)  ──▶  ML service (FastAPI)
        ▲                                        │        │                 HistGradientBoosting
        │  siren / valve commands                │        └──▶ MongoDB Atlas (devices, readings)
        └────────────────────────────────────────┤
                                                 ▼
                                Dashboard (frontend/index.html)
```

1. The device sends 12 sensor values (temperature, humidity, TVOC, eCO2, raw H2, raw ethanol, pressure, PM1.0, PM2.5, NC0.5, NC1.0, NC2.5) with its secret ingest key.
2. The backend keeps the device's last 120 readings and sends that window to the model.
3. The model turns the window into 26 features (current values plus 60-reading change, 120-reading mean and spread of TVOC, PM2.5, NC0.5, H2 and ethanol) and returns a stage and a confidence.
4. The backend stores the reading with its stage in MongoDB and pushes it to the dashboard live.

## Repository layout

| Path | What it is |
|---|---|
| `frontend/index.html` | The dashboard: live values, stage, chart, alarm page, siren and valve controls |
| `backend/sniffy-mongo.js` | The API: devices, readings, model calls, commands, Socket.IO, and serves the dashboard |
| `backend/sniffy-simulator.js` | Replays real recorded readings as if it were the ESP32 |
| `backend/demo-*.csv` | Replay data from the public Kaggle *Smoke Detection* dataset |
| `ml-service/` | FastAPI service around the trained classifier (`model/sniffy_classifier.joblib`) |
| `Dockerfile` | Runs the model service and the backend in one container (used by Railway) |
| `demo-live.bat` | Sends the quick demo replay to the live backend from a Windows laptop |
| `run-all.bat` | Runs model, backend and simulator on your own machine |

## Stages

| `stage_id` | Stage | Meaning |
|---|---|---|
| 0 | Safe | Clean air |
| 1 | Elevated | Gas or particles above normal |
| 2 | Pre-fire | Pattern that comes before a fire |
| 3 | Fire | Fire conditions |

## API

Base URL: `https://sniffy-production-712a75f3.up.railway.app`

| Method and path | Auth | What it does |
|---|---|---|
| `GET /health` | none | `{"ok":true,"model":true}` when the database and the model are up |
| `POST /api/devices` | `x-admin-key` | Creates a device, returns its code and ingest key |
| `POST /api/readings` | `x-ingest-key` | A device sends one reading; the reply has the stage |
| `GET /api/devices/:code` | none | Checks a device code |
| `GET /api/devices/:code/history?limit=120` | none | Recent readings with stages, oldest first |
| `POST /api/devices/:code/commands` | `x-control-pin` | `{"command":"siren_on"}`, also `siren_off`, `valve_close`, `valve_open` |

Live updates use Socket.IO: emit `join` with the device code, then listen for `reading` and `command`.

## Run it on your own machine

Needs Node.js 18+, Python 3.11+ and a MongoDB connection string.

1. Copy `backend/.env.example` to `backend/.env` and fill in `MONGODB_URI`, `ADMIN_KEY` and `CONTROL_PIN`.
2. Model service, in `ml-service/`:
   ```
   pip install -r requirements.txt
   uvicorn app.main:app --port 8000
   ```
3. Backend, in `backend/`:
   ```
   npm install
   npm start
   ```
4. Simulator, in `backend/` (another terminal): `SCENARIO=quick npm run simulate`, then open http://localhost:3000 and enter the device code it prints.

On Windows, `run-all.bat` does steps 2 to 4 for you.

## Environment variables

| Name | Required | Purpose |
|---|---|---|
| `MONGODB_URI` | yes | MongoDB Atlas connection string |
| `ADMIN_KEY` | yes | Protects device creation |
| `CONTROL_PIN` | yes | 6+ characters, needed for siren and valve commands |
| `ML_URL` | no | Model service address (default `http://localhost:8000`) |
| `SESSION_GAP_MS` | no | A gap longer than this starts a new window (default 60000) |
| `FRONTEND_ORIGIN` | no | Restricts which sites may call the API (default: any) |

## Limitations

- The model was trained on lab recordings from one public dataset; it has not been calibrated on our own sensors.
- It needs 120 readings before its first decision.
- Temperature is shown but is not one of the model's inputs.
- The seconds-to-fire estimate is disabled (`/api/predict-time` returns 410) because that model was never trained.
