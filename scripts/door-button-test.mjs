// Tests the alert buttons the way the phone uses them: arm, simulate the door opening,
// read the alert from ntfy (as the phone login), then POST the button's own request.
// Env: NTFY_PHONE_USER/PASS, DEV (default sensors/door1), NTFY_URL (default http://127.0.0.1:2586). Waits for: alarm (to test Silence) when WITH_ALARM=1.
import mqtt from "mqtt";
import { loadEnvFile } from "../dist/envfile.js";
loadEnvFile();
const D = process.env.DEV || "sensors/door1", NTFY = (process.env.NTFY_URL || "http://127.0.0.1:2586").replace(/\/$/, "");
const auth = "Basic " + Buffer.from(`${process.env.NTFY_PHONE_USER}:${process.env.NTFY_PHONE_PASS}`).toString("base64");
const t0 = Date.now(); const ts = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(5) + "s";
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const c = await mqtt.connectAsync(process.env.MQTT_URL, { username: process.env.MQTT_USERNAME, password: process.env.MQTT_PASSWORD, reconnectPeriod: 0 });
let state = null;
c.on("message", (t, b, p) => { if (t.endsWith("/alarm/state")) { state = String(b); if (!p.retain) console.log(`${ts()}  state: ${state}`); }
  if (t.endsWith("/buzzer/set")) console.log(`${ts()}  buzzer: ${b}`); });
await c.subscribeAsync([`${D}/alarm/state`, `${D}/buzzer/set`]);
const pub = (s, v) => c.publishAsync(`${D}/${s}`, v);
async function lastAlert(title) {
  const r = await fetch(`${NTFY}/door-alarm/json?poll=1&since=2m`, { headers: { Authorization: auth } });
  const msgs = (await r.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.title === title);
  return msgs.at(-1);
}
async function press(alert, label) {
  const a = alert.actions.find((x) => x.label === label);
  console.log(`${ts()}  >> pressing "${label}" (POST ${a.url}, body ${a.body.replace(/@\d+/, "@<time>")}, token ${a.headers.Authorization.startsWith("Bearer tk_") ? "present" : "MISSING"})`);
  const r = await fetch(a.url, { method: a.method, headers: a.headers, body: a.body });
  console.log(`${ts()}     ntfy said HTTP ${r.status}`);
}
await sleep(1);
console.log(`${ts()}  >> arm_now:test, then simulate the door closing and opening`);
await pub("alarm/set", "arm_now:test"); await sleep(1.5);
await pub("door", "closed"); await sleep(1); await pub("door", "open"); await sleep(2);
if (process.env.WITH_ALARM) {
  console.log(`${ts()}  >> waiting out the entry delay`);
  while (state !== "alarm") await sleep(0.5);
  await sleep(2);
  const al = await lastAlert("ALARM: door alarm sounding");
  console.log(`${ts()}  alarm alert has buttons: ${al.actions.map((a) => a.label).join(", ")}`);
  await press(al, "Silence buzzer"); await sleep(4);
  await press(al, "Disarm"); await sleep(4);
} else {
  const al = await lastAlert("Door opened while armed");
  console.log(`${ts()}  entry alert has buttons: ${al.actions.map((a) => a.label).join(", ")}`);
  await press(al, "Disarm"); await sleep(4);
}
console.log(`${ts()}  final state: ${state}`);
await c.endAsync();
