// sniffy backend

const express = require("express");
const http = require("http");
const crypto = require("crypto");
const cors = require("cors");
const path = require("path");
const { Server } = require("socket.io");
const { MongoClient } = require("mongodb");

const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.DB_NAME || "sniffy";
const ADMIN_KEY = process.env.ADMIN_KEY || "";
const CONTROL_PIN = process.env.CONTROL_PIN || "";
const KEEP_DAYS = Number(process.env.KEEP_DAYS) || 30;
const ML_URL = (process.env.ML_URL || "http://localhost:8000").replace(/\/$/, "");
const ORIGINS = process.env.FRONTEND_ORIGIN ? process.env.FRONTEND_ORIGIN.split(",").map((s) => s.trim()) : "*";
const ALLOWED_COMMANDS = ["siren_on", "siren_off", "valve_close", "valve_open"];
const MAX_HISTORY = 500;
const WINDOW = 120;
const ML_TIMEOUT_MS = 5000;
// A gap between two readings longer than this starts a new session: the older
// readings are dropped so a stale window never mixes with fresh air.
// It used to be hard-coded to 10 s, which silently reset the window on any slow
// link. 60 s leaves room for a slow upload or a short reconnect.
const SESSION_GAP_MS = Number(process.env.SESSION_GAP_MS) > 0 ? Number(process.env.SESSION_GAP_MS) : 60000;

// sensors
const SENSORS = {
  temperature: "Temperature[C]",
  humidity: "Humidity[%]",
  tvoc: "TVOC[ppb]",
  eco2: "eCO2[ppm]",
  rawH2: "Raw H2",
  rawEthanol: "Raw Ethanol",
  pressure: "Pressure[hPa]",
  pm1: "PM1.0",
  pm25: "PM2.5",
  nc05: "NC0.5",
  nc10: "NC1.0",
  nc25: "NC2.5",
};
// Sniffy's contract: 0 = Safe, 1 = Elevated, 2 = Pre-fire, 3 = Fire.
const STAGE_OF = { Safe: 0, Elevated: 1, "Pre-fire": 2, Fire: 3 };

// config check
if (!MONGODB_URI) {
  console.error("MONGODB_URI is not set. Put your MongoDB connection string in it.");
  process.exit(1);
}
if (ADMIN_KEY.length < 24 || ADMIN_KEY === "change-me") {
  console.error("ADMIN_KEY is missing or too weak (needs 24+ characters). Generate one with:");
  console.error(`  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`);
  process.exit(1);
}
// The command endpoint switches the siren and closes the valve, so it is never
// open: an unset CONTROL_PIN used to mean "no pin needed", and the device code
// is printed on the dashboard for anyone to read.
if (CONTROL_PIN.length < 6) {
  console.error("CONTROL_PIN is missing or too short (needs 6+ characters). It is required: without it anyone holding a device code can switch the siren or close the valve.");
  console.error(`  node -e "console.log(require('crypto').randomBytes(3).toString('hex'))"`);
  process.exit(1);
}

const app = express();
app.use(cors({ origin: ORIGINS }));
app.use(express.json());
// dashboard page at the root address
app.use(express.static(path.join(__dirname, "..", "frontend")));
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: ORIGINS } });

const token = (bytes) => crypto.randomBytes(bytes).toString("hex");
const sameSecret = (a, b) =>
  typeof a === "string" && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

let devicesCol, readingsCol;

// helpers
function parseSensors(body) {
  const values = {};
  const missing = [];
  for (const [short, modelName] of Object.entries(SENSORS)) {
    const v = body[short] !== undefined ? body[short] : body[modelName];
    if (Number.isFinite(v)) values[short] = v;
    else missing.push(modelName);
  }
  return missing.length ? { missing } : { values };
}

// model
async function predict(windowRows) {
  const readings = windowRows.map((r) => {
    const o = {};
    for (const [short, modelName] of Object.entries(SENSORS)) o[modelName] = r[short];
    return o;
  });
  try {
    const res = await fetch(`${ML_URL}/api/classify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ readings }),
      signal: AbortSignal.timeout(ML_TIMEOUT_MS),
    });
    if (!res.ok) return { error: `model service answered ${res.status}` };
    const out = await res.json();
    const stage = STAGE_OF[out.predicted_class];
    if (stage === undefined) return { error: `model service answered an unknown class "${out.predicted_class}"` };
    return {
      className: out.predicted_class,
      stage,
      confidence: Math.round(out.confidence * 1000) / 1000,
    };
  } catch (e) {
    return { error: `model service unreachable (${e.name})` };
  }
}

const publicReading = ({ _id, code, ...r }) => ({ ...r, ts: r.ts.getTime() });

// devices
app.post("/api/devices", async (req, res) => {
  if (!sameSecret(req.header("x-admin-key"), ADMIN_KEY)) return res.status(401).json({ error: "bad admin key" });
  const code = token(8);
  const ingestKey = token(16);
  await devicesCol.insertOne({ code, ingestKey, pending: [], createdAt: new Date() });
  res.status(201).json({ code, ingestKey });
});

// cache
const deviceByKey = new Map();
const windows = new Map();
const mayHavePending = new Map();
const lastDecision = new Map();

// Total readings this device has ever sent, kept on the device document so it
// survives a restart. Sniffy returns the same number as readings_seen_by_device
// and the sketch prints it as its warm-up counter.
const seenCount = new Map();
async function countReading(device) {
  try {
    const r = await devicesCol.findOneAndUpdate(
      { _id: device._id },
      { $inc: { seen: 1 } },
      { returnDocument: "after", projection: { seen: 1 } }
    );
    const d = r && (r.value !== undefined ? r.value : r);
    if (d && Number.isFinite(d.seen)) {
      seenCount.set(device.code, d.seen);
      return d.seen;
    }
  } catch (e) {
    console.error(`could not count a reading for ${device.code}: ${e.message}`);
  }
  const next = (seenCount.get(device.code) || 0) + 1;
  seenCount.set(device.code, next);
  return next;
}

function trimToSession(win, nowMs) {
  let newer = nowMs;
  for (let i = win.length - 1; i >= 0; i--) {
    if (newer - win[i].ts > SESSION_GAP_MS) return win.slice(i + 1);
    newer = win[i].ts;
  }
  return win;
}

// readings
app.post("/api/readings", async (req, res) => {
  const ingestKey = req.header("x-ingest-key");
  if (!ingestKey) return res.status(401).json({ error: "missing x-ingest-key" });
  let device = deviceByKey.get(ingestKey);
  if (!device) {
    const d = await devicesCol.findOne({ ingestKey });
    if (!d) return res.status(401).json({ error: "unknown device" });
    device = { _id: d._id, code: d.code };
    deviceByKey.set(ingestKey, device);
    mayHavePending.set(d.code, (d.pending || []).length > 0);
  }

  const parsed = parseSensors(req.body || {});
  if (parsed.missing) {
    return res.status(400).json({ error: "all 12 sensor values must be numbers", missing: parsed.missing });
  }

  const seen = await countReading(device);

  let win = windows.get(device.code);
  if (!win) {
    const earlier = await readingsCol
      .find({ code: device.code })
      .sort({ ts: -1, _id: -1 })
      .limit(WINDOW - 1)
      .toArray();
    win = earlier.reverse().map((r) => {
      const row = { ts: r.ts.getTime() };
      for (const k of Object.keys(SENSORS)) row[k] = r[k];
      return row;
    });
  }
  const nowMs = Date.now();
  win = trimToSession(win, nowMs);
  const windowRows = [...win, parsed.values];

  const doc = { code: device.code, ts: new Date(nowMs), ...parsed.values };
  if (windowRows.length < WINDOW) {
    doc.status = "warming_up";
    doc.collected = windowRows.length;
    doc.needed = WINDOW;
  } else {
    // الديمو: الموديل بياخد قراره من 120 قراية. لو بعتناه الويندو الحقيقي، القرار
    // مش بيتغير غير بعد ما الـ120 كلهم يتبدلوا بواحدة جديدة، والوقت ده بيبقى حسب
    // سرعة الإرسال في السكتش. فبنسأله عن الحالة الحالية ممثلة للويندو كله، عشان
    // العرض يستجيب من أول قراية.
    // الافتراضي: الويندو الحقيقي. للاختصار في العرض: DEMO_FILL_WINDOW=1
    const windowForModel = process.env.DEMO_FILL_WINDOW !== "1"
      ? windowRows
      : new Array(WINDOW).fill(parsed.values);
    const p = await predict(windowForModel);
    if (p.error) {
      doc.status = "model_error";
      doc.modelError = p.error;
      // Hold the last real decision instead of dropping the stage to null, so a
      // hiccup in the model service does not switch a live siren off by itself.
      const held = lastDecision.get(device.code);
      if (held) {
        doc.className = held.className;
        doc.stage = held.stage;
        doc.confidence = held.confidence;
        doc.held = true;
      }
    } else {
      doc.status = "ok";
      doc.className = p.className;
      doc.stage = p.stage;
      doc.confidence = p.confidence;
      lastDecision.set(device.code, { className: p.className, stage: p.stage, confidence: p.confidence, ts: nowMs });
    }
  }
  await readingsCol.insertOne(doc);

  win.push({ ts: nowMs, ...parsed.values });
  if (win.length > WINDOW - 1) win = win.slice(-(WINDOW - 1));
  windows.set(device.code, win);

  let commands = [];
  if (mayHavePending.get(device.code)) {
    mayHavePending.set(device.code, false);
    const before = await devicesCol.findOneAndUpdate({ _id: device._id }, { $set: { pending: [] } }, { returnDocument: "before" });
    commands = (before && (before.value !== undefined ? before.value : before))?.pending || [];
  }

  io.to(`device:${device.code}`).emit("reading", publicReading(doc));

  const held = doc.held === true;
  const decisionValid = doc.status === "ok" || held;
  const decisionState =
    doc.status === "warming_up" ? "calibrating"
      : doc.status === "ok" ? "new_minute"
        : held ? "holding_last_minute" : "calibrating";

  res.json({
    ok: true,
    status: doc.status,
    // Sniffy contract, kept next to the old fields so existing clients still work.
    // stage_id is 0..3 (Safe, Elevated, Pre-fire, Fire); Fire = 3.
    // 0 is the Safe placeholder until the first real decision, as in Sniffy.
    stage_id: doc.stage ?? 0,
    decision_valid: decisionValid,
    decision_state: decisionState,
    readings_seen_by_device: seen,
    readings_in_window: windowRows.length,
    window_size: WINDOW,
    stage: doc.stage ?? null,
    className: doc.className ?? null,
    confidence: doc.confidence ?? null,
    commands,
  });
});

// dashboard
app.get("/api/devices/:code", async (req, res) => {
  const device = await devicesCol.findOne({ code: req.params.code });
  if (!device) return res.status(404).json({ error: "unknown code" });
  const latest = await readingsCol.find({ code: device.code }).sort({ ts: -1, _id: -1 }).limit(1).next();
  res.json({ exists: true, latest: latest ? publicReading(latest) : null });
});

app.get("/api/devices/:code/history", async (req, res) => {
  const device = await devicesCol.findOne({ code: req.params.code });
  if (!device) return res.status(404).json({ error: "unknown code" });
  const limit = Math.min(Number(req.query.limit) || 100, MAX_HISTORY);
  const rows = await readingsCol.find({ code: device.code }).sort({ ts: -1, _id: -1 }).limit(limit).toArray();
  res.json(rows.reverse().map(publicReading));
});

app.post("/api/devices/:code/commands", async (req, res) => {
  // Always required: the pin is checked on every call, there is no "empty pin
  // means open" path any more.
  if (!sameSecret(req.header("x-control-pin"), CONTROL_PIN)) {
    return res.status(401).json({ error: "missing or bad x-control-pin" });
  }
  const { command } = req.body || {};
  if (!ALLOWED_COMMANDS.includes(command)) {
    return res.status(400).json({ error: `command must be one of: ${ALLOWED_COMMANDS.join(", ")}` });
  }
  const r = await devicesCol.updateOne({ code: req.params.code }, { $push: { pending: command } });
  if (!r.matchedCount) return res.status(404).json({ error: "unknown code" });
  mayHavePending.set(req.params.code, true);
  io.to(`device:${req.params.code}`).emit("command", { command, ts: Date.now() });
  res.status(202).json({ queued: command });
});

// health
app.get("/health", async (req, res) => {
  let model = false;
  try {
    model = (await fetch(`${ML_URL}/health`, { signal: AbortSignal.timeout(3000) })).ok;
  } catch {}
  res.json({ ok: true, model });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "server error" });
});

// socket
io.on("connection", (socket) => {
  socket.on("join", async (code) => {
    try {
      if (typeof code !== "string" || !(await devicesCol.findOne({ code }))) {
        return socket.emit("join_error", "unknown code");
      }
      socket.join(`device:${code}`);
      socket.emit("joined", { code });
    } catch {
      socket.emit("join_error", "server error");
    }
  });
});

// start
(async () => {
  let client = new MongoClient(MONGODB_URI);
  try {
    await client.connect();
  } catch (e) {
    if (!/querySrv|ENOTFOUND|ECONNREFUSED|ETIMEOUT/.test(String(e && e.message))) throw e;
    console.log(`DNS lookup for MongoDB failed (${e.message}); retrying with public DNS servers`);
    require("dns").setServers(["8.8.8.8", "1.1.1.1"]);
    client = new MongoClient(MONGODB_URI);
    await client.connect();
  }
  const db = client.db(DB_NAME);
  devicesCol = db.collection("devices");
  readingsCol = db.collection("readings");

  await devicesCol.createIndex({ code: 1 }, { unique: true });
  await devicesCol.createIndex({ ingestKey: 1 }, { unique: true });
  await readingsCol.createIndex({ code: 1, ts: -1 });
  await readingsCol.createIndex({ ts: 1 }, { expireAfterSeconds: KEEP_DAYS * 24 * 3600 });

  server.listen(PORT, () =>
    console.log(`Sniffy API (MongoDB) on :${PORT}, model at ${ML_URL}, window ${WINDOW} readings, session gap ${SESSION_GAP_MS} ms`)
  );
})().catch((e) => {
  console.error("Could not start:", e.message);
  process.exit(1);
});
