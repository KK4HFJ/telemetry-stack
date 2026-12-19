// Simulates the fridge probe for testing the fridge monitor without hardware:
// cold, then too warm for longer than LIMIT_MIN, then cold again, then silence (for the quiet alert),
// and prints what ntfy received. Env: DEV (default sensors/fridge1), WARM_S (default 90), QUIET_S
// (default 150), NTFY_URL, NTFY_TOPIC (default fridge), NTFY_PHONE_USER/PASS; MQTT from the .env.
import mqtt from "mqtt";
import { loadEnvFile } from "../dist/envfile.js";
loadEnvFile();
const E = process.env, DEV = E.DEV || "sensors/fridge1";
const WARM_S = Number(E.WARM_S || 90), QUIET_S = Number(E.QUIET_S || 150);
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const t0 = Date.now(), ts = () => ((Date.now() - t0) / 1000).toFixed(0).padStart(4) + "s";
const c = await mqtt.connectAsync(E.MQTT_URL, { username: E.MQTT_USERNAME, password: E.MQTT_PASSWORD });
const send = async (t) => { await c.publishAsync(`${DEV}/env`, JSON.stringify({ temp_c: t })); console.log(ts(), "reading", t); };
await c.publishAsync(`${DEV}/status`, "online", { retain: true });
for (let i = 0; i < 2; i++) { await send(3.8); await sleep(10); }
for (let s = 0; s < WARM_S; s += 10) { await send(9.2); await sleep(10); }
await send(4.1); await sleep(10); await send(3.9);
console.log(ts(), `silent for ${QUIET_S} s`); await sleep(QUIET_S);
await send(3.7); await sleep(5);
await c.publishAsync(`${DEV}/status`, "offline", { retain: true });
await c.endAsync();
const since = Math.floor(t0 / 1000) - 2;
const auth = "Basic " + Buffer.from(`${E.NTFY_PHONE_USER}:${E.NTFY_PHONE_PASS}`).toString("base64");
const r = await fetch(`${E.NTFY_URL}/${E.NTFY_TOPIC || "fridge"}/json?poll=1&since=${since}`, { headers: { Authorization: auth } });
const msgs = (await r.text()).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.event === "message");
console.log(`ntfy got ${msgs.length} alerts:`); for (const m of msgs) console.log(`  +${m.time - since - 2}s  [p${m.priority || 3}] ${m.title}: ${m.message}`);
