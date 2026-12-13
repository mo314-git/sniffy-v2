// Sniffy simulator: pretends to be the ESP32 by replaying REAL readings from the training dataset,
// so the model sees exactly the kind of data it was trained on.
// Needs Node 18+ (built-in fetch), no npm install. Keep demo-fire.csv and demo-gas.csv next to this file.
//
// 1) start the model service (in the ML repo's project folder):  uvicorn app.main:app --port 8000
// 2) start the backend:   MONGODB_URI=... ADMIN_KEY=... node sniffy-mongo.js
// 3) run this:            ADMIN_KEY=... node sniffy-simulator.js
//    It creates a device and prints the device code: type that code on the website.
//
// Two scenarios, each a single real recording (gluing recordings together made the sensor values jump
// and caused false alarms):
//   SCENARIO=fire (default)  Safe -> Pre-fire -> Fire      (1600 readings)
//   SCENARIO=gas             Safe -> Elevated gas -> Safe  (1023 readings)
//   SCENARIO=quick           demo clip: Safe -> Pre-fire -> Fire -> back to Safe (359 readings, ~2-3 minutes)
//                            Fire part: real readings with most of the 15-minute pre-fire phase cut out.
//                            Ending: 30 generated readings easing from fire back to clean air (the dataset
//                            never records a fire ending), then 120 real clean-air readings.
// Each run creates a fresh device, so the two scenarios never mix in one model window.
// The model needs 120 readings before its first answer, so the first 119 say "warming up".
//
// Options (env vars):
//   API=http://localhost:3000    backend address (use your Render URL later)
//   ADMIN_KEY=...                needed to auto-create a device
//   DEVICE_CODE / INGEST_KEY     reuse an existing device instead of creating one
//   SCENARIO=fire | gas | quick  which recording to replay
//   TICK_MS=1000                 time between readings. 100 = fire replay in under 3 minutes
//   LOOP=1                       restart the replay when it finishes
//   QUIET=1                      print only when the predicted class changes

const fs = require("fs");
const path = require("path");

const API = (process.env.API || "http://localhost:3000").replace(/\/$/, "");
const TICK_MS = process.env.TICK_MS === undefined || process.env.TICK_MS === "" ? 1000 : Number(process.env.TICK_MS);
const LOOP = process.env.LOOP === "1";
const QUIET = process.env.QUIET === "1";
const SCENARIO = ["gas", "quick"].includes(process.env.SCENARIO) ? process.env.SCENARIO : "fire";

// ---------- load the replay file ----------
const lines = fs.readFileSync(path.join(__dirname, `demo-${SCENARIO}.csv`), "utf8").trim().split(/\r?\n/);
const header = lines[0].split(",");
const rows = lines.slice(1).map((line) => {
  const cells = line.split(",");
  const reading = {};
  header.forEach((h, i) => {
    if (h !== "true_class") reading[h] = Number(cells[i]);
  });
  const labelCol = header.indexOf("true_class");
  return { reading, trueClass: labelCol >= 0 ? cells[labelCol] : null };
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getDevice() {
  if (process.env.DEVICE_CODE && process.env.INGEST_KEY) {
    return { code: process.env.DEVICE_CODE, ingestKey: process.env.INGEST_KEY };
  }
  const res = await fetch(`${API}/api/devices`, {
    method: "POST",
    headers: { "x-admin-key": process.env.ADMIN_KEY || "" },
  });
  if (!res.ok) throw new Error(`could not create device (${res.status}). Is the backend running and ADMIN_KEY correct?`);
  return res.json();
}

async function replay(ingestKey) {
  let lastShown = null;
  for (let i = 0; i < rows.length; i++) {
    const { reading, trueClass } = rows[i];
    try {
      const res = await fetch(`${API}/api/readings`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-ingest-key": ingestKey },
        body: JSON.stringify(reading), // the 12 sensor values, named exactly as the model expects
      });
      const out = await res.json();
      let said;
      if (out.status === "warming_up") said = "warming up (model needs 120 readings)";
      else if (out.status === "ok") said = `${out.className} (stage ${out.stage}, ${Math.round(out.confidence * 100)}%)`;
      else said = `no prediction: ${out.status || out.error}`;
      const cmds = out.commands && out.commands.length ? `  <- commands: ${out.commands.join(", ")}` : "";

      if (!QUIET || said.split(" (")[0] !== lastShown || cmds) {
        const truth = trueClass ? `true: ${trueClass.padEnd(8)}  ` : "";
        console.log(`#${String(i + 1).padStart(4)}  ${truth}model: ${said}${cmds}`);
        lastShown = said.split(" (")[0];
      }
      // this is where the real ESP32 would switch the siren/valve relays
    } catch (e) {
      console.log(`#${i + 1} could not reach backend: ${e.message}`);
    }
    await sleep(TICK_MS);
  }
}

(async () => {
  const { code, ingestKey } = await getDevice();
  console.log("==================================================");
  console.log(` Device code (type this on the website): ${code}`);
  console.log(` Ingest key (reuse with INGEST_KEY=):     ${ingestKey}`);
  console.log(` Scenario "${SCENARIO}": replaying ${rows.length} readings, one every ${TICK_MS} ms`);
  console.log("==================================================");
  console.log("Starting in 5 seconds, open the dashboard and enter the code now...\n");
  await sleep(5000);

  do {
    await replay(ingestKey);
    if (LOOP) console.log("\n--- replay finished, restarting ---\n");
  } while (LOOP);
  console.log("\nReplay finished.");
})().catch((e) => {
  console.error("Error:", e.message);
  process.exit(1);
});
