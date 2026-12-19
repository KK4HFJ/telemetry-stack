// Puts the fridge monitor on a Node-RED tab "fridge monitor" through Node-RED's Admin API:
// the readings and status in, the alert logic, phone alerts (ntfy) and the event log.
// The readings themselves are already logged by the stack's starter flow (<prefix>/+/env -> measurement env).
// One tab per device ("fridge monitor (fridge1)"), so a second fridge gets its own. Safe to run again:
// it replaces only its own nodes (ids starting "fridge-<device>-"). REMOVE=1 deletes that device's tab.
// Settings come from the environment (install.sh sets them); the ntfy password goes into Node-RED's
// encrypted credentials and is never printed.
import fs from "node:fs";
import http from "node:http";
const E = process.env;
const need = (k) => { if (!E[k]) throw new Error(`${k} is not set`); return E[k]; };
const NR = (E.NR_URL || "http://127.0.0.1:1880").replace(/\/$/, "");
const DEV = E.DEV || `${E.TOPIC_PREFIX || "sensors"}/${E.DEVICE || "fridge1"}`;
const NTFY_BASE = need("NTFY_URL").replace(/\/$/, ""), NTFY_USER = E.NTFY_USER || "stack", pass = need("NTFY_PASS");
const ORG = E.INFLUX_ORG || "home", BUCKET = E.INFLUX_BUCKET || "sensors";
const NAME = DEV.split("/").pop(), LABEL = `fridge monitor (${NAME})`, ID = `fridge-${NAME}-`;
const S = { LIMIT_C: E.LIMIT_C || "7", LIMIT_MIN: E.LIMIT_MIN || "15", QUIET_MIN: E.QUIET_MIN || "10", NTFY_TOPIC: E.NTFY_TOPIC || "fridge" };
let auth = {};
if (E.NR_USER) {   // Node-RED with a login (the stack's has one): swap it for an access token
  const r = await fetch(`${NR}/auth/token`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: "node-red-admin", grant_type: "password", scope: "*", username: E.NR_USER, password: need("NR_PASS") }) });
  if (!r.ok) throw new Error(`Node-RED login failed: ${r.status}`);
  auth = { Authorization: `Bearer ${(await r.json()).access_token}` };
}
// node:http rather than fetch, so a Host header can be set (Node-RED behind a reverse proxy: NR_HOST)
const call = (method, path, body) => new Promise((ok, bad) => {
  const data = body ? JSON.stringify(body) : undefined;
  const r = http.request(NR + path, { method, timeout: 20000, headers: { ...auth, ...(E.NR_HOST ? { Host: E.NR_HOST } : {}), Accept: "application/json",
    "Node-RED-API-Version": "v2", ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}) } },
    (s) => { let t = ""; s.on("data", (c) => (t += c)); s.on("end", () => (s.statusCode < 300 ? ok(t ? JSON.parse(t) : {}) : bad(new Error(`${method} ${path}: ${s.statusCode} ${t}`)))); });
  r.on("error", bad); r.end(data);
});
const { flows } = await call("GET", "/flows");
const pick = (type, name) => flows.find((n) => n.type === type && (!name || n.name === name)) || flows.find((n) => n.type === type);
const brk = pick("mqtt-broker", E.NR_BROKER), idb = pick("influxdb", E.NR_INFLUX);
if (!brk || !idb) throw new Error("Node-RED needs an MQTT broker and an InfluxDB connection first (the stack's install makes them)");
let tab = flows.find((n) => n.type === "tab" && n.label === LABEL);
if (E.REMOVE === "1") {
  if (tab) await call("DELETE", `/flow/${tab.id}`);
  console.log(tab ? `removed the "${LABEL}" tab` : "nothing to remove"); process.exit(0);
}
if (!tab) tab = { id: (await call("POST", "/flow", { label: LABEL, nodes: [] })).id };
const flow = await call("GET", `/flow/${tab.id}`);
const keep = flow.nodes.filter((n) => !String(n.id).startsWith(ID));   // anything the user added stays
const logic = fs.readFileSync(new URL("./fridge-logic.js", import.meta.url), "utf8");
const nodes = [
  { id: ID + "in-env", type: "mqtt in", name: "readings", topic: `${DEV}/env`, qos: "0", datatype: "json", broker: brk.id, nl: false, rap: true, rh: 0, inputs: 0, x: 130, y: 60, wires: [[ID + "fn"]] },
  { id: ID + "in-status", type: "mqtt in", name: "device status", topic: `${DEV}/status`, qos: "0", datatype: "utf8", broker: brk.id, nl: false, rap: true, rh: 0, inputs: 0, x: 140, y: 110, wires: [[ID + "fn"]] },
  { id: ID + "tick", type: "inject", name: "every 30 s", props: [{ p: "topic", vt: "str" }], topic: "tick", repeat: "30", crontab: "", once: true, onceDelay: "5", x: 140, y: 160, wires: [[ID + "fn"]] },
  { id: ID + "fn", type: "function", name: `fridge logic (over ${S.LIMIT_C} °C for ${S.LIMIT_MIN} min; quiet ${S.QUIET_MIN} min)`, func: logic, outputs: 2, timeout: 0, noerr: 0,
    initialize: "", finalize: "", libs: [], outputLabels: ["phone (ntfy)", "log"], x: 420, y: 110, wires: [[ID + "ntfy"], [ID + "log"]] },
  { id: ID + "ntfy", type: "http request", name: "ntfy → phone", method: "POST", ret: "obj", paytoqs: "ignore", url: NTFY_BASE, tls: "", persist: false, proxy: "", insecureHTTPParser: false,
    authType: "basic", senderr: false, headers: [], credentials: { user: NTFY_USER, password: pass }, x: 720, y: 80, wires: [[ID + "ntfy-dbg"]] },
  { id: ID + "ntfy-dbg", type: "debug", name: "ntfy reply", active: true, tosidebar: true, console: false, tostatus: true, complete: "statusCode", targetType: "msg", statusVal: "statusCode", statusType: "msg", x: 900, y: 80, wires: [] },
  { id: ID + "log", type: "influxdb out", influxdb: idb.id, name: "fridge_events", measurement: "fridge_events", precision: "", retentionPolicy: "", database: "", precisionV18FluxV20: "ms", retentionPolicyV18Flux: "", org: ORG, bucket: BUCKET, x: 720, y: 140, wires: [] },
];
const env = [{ name: "DEV", type: "str", value: DEV }, ...Object.entries(S).map(([name, value]) => ({ name, type: name === "NTFY_TOPIC" ? "str" : "num", value }))];
await call("PUT", `/flow/${tab.id}`, { ...flow, env, info: "Fridge monitor (projects/fridge-monitor): alerts when the fridge stays too warm, and when the sensor goes quiet. The readings are logged by the stack's starter flow.", nodes: [...keep, ...nodes] });
console.log(`deployed ${nodes.length} fridge-monitor nodes for ${DEV} on tab "${LABEL}" (kept ${keep.length} of yours)`);
