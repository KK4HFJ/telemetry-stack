// Puts the door alarm on a Node-RED tab "door alarm" through Node-RED's Admin API: the door log,
// the alarm logic, phone alerts and buttons (ntfy), the schedule and the optional calendar check.
// Safe to run again: it replaces only its own nodes (ids starting "alarm-").
// Settings come from the environment (projects/door-alarm/install.sh sets them from the stack's .env).
// Passwords and tokens go into Node-RED's encrypted credentials and are never printed.
import fs from "node:fs";
import http from "node:http";
const E = process.env;
const need = (k) => { if (!E[k]) throw new Error(`${k} is not set`); return E[k]; };
const NR = (E.NR_URL || "http://127.0.0.1:1880").replace(/\/$/, "");
const DEV = E.DEV || `${E.TOPIC_PREFIX || "sensors"}/${E.DEVICE || "door1"}`;   // the device's topics: <prefix>/<device>/...
const NTFY_BASE = need("NTFY_URL").replace(/\/$/, "");      // as Node-RED reaches it, e.g. http://ntfy:80
const NTFY_PUBLIC = (E.NTFY_PUBLIC_URL || NTFY_BASE).replace(/\/$/, ""); // as the phone reaches it, e.g. http://192.168.1.50:2586
const NTFY_USER = E.NTFY_USER || "stack", pass = need("NTFY_PASS"), btnToken = need("NTFY_BUTTON_TOKEN");
const NTFY_TOPIC = E.NTFY_TOPIC || "door-alarm", CMD_TOPIC = `${NTFY_TOPIC}-cmd`;
const ORG = E.INFLUX_ORG || "home", BUCKET = E.INFLUX_BUCKET || "sensors";
const EXIT_S = E.EXIT_S || "60", ENTRY_S = E.ENTRY_S || "30", NIGHT_FROM = E.NIGHT_FROM ?? "23", NIGHT_TO = E.NIGHT_TO ?? "6";
const awayUrl = E.AWAY_URL || "";   // optional: see AGENTS.md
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
let tab = flows.find((n) => n.type === "tab" && n.label === "door alarm");
if (E.REMOVE === "1") {   // uninstall: delete the tab and everything on it
  if (tab) await call("DELETE", `/flow/${tab.id}`);
  console.log(tab ? 'removed the "door alarm" tab' : "nothing to remove"); process.exit(0);
}
if (!tab) tab = { id: (await call("POST", "/flow", { label: "door alarm", nodes: [] })).id };
const flow = await call("GET", `/flow/${tab.id}`);
// keep anything the user added; drop our old nodes (and the names an early version used)
const keep = flow.nodes.filter((n) => !String(n.id).startsWith("alarm-") && !["door-in", "door-fmt", "door-log"].includes(n.id));
const code = fs.readFileSync(new URL("./alarm-logic.js", import.meta.url), "utf8");
const reader = fs.readFileSync(new URL("./command-reader.js", import.meta.url), "utf8");
const delivery = fs.readFileSync(new URL("./alert-delivery.js", import.meta.url), "utf8");
const schedule = fs.readFileSync(new URL("./schedule.js", import.meta.url), "utf8");
const awayCheck = fs.readFileSync(new URL("./away-check.js", import.meta.url), "utf8");
const y = 200;
const nodes = [
  { id: "alarm-in-dev", type: "mqtt in", name: "door + sensor status", topic: `${DEV}/+`, qos: "1", datatype: "utf8", broker: brk.id, nl: false, rap: true, rh: 0, inputs: 0, x: 150, y, wires: [["alarm-fn", "alarm-door-only"]] },
  { id: "alarm-door-only", type: "switch", name: "door moves only", property: "topic", propertyType: "msg", rules: [{ t: "regex", v: "/door$", vt: "str" }], checkall: "true", repair: false, outputs: 1, x: 380, y: 80, wires: [["alarm-door-fmt"]] },
  { id: "alarm-door-fmt", type: "change", name: "event → fields + device tag", rules: [{ t: "set", p: "payload", pt: "msg", to: '[{"event": "door_" & payload, "open": payload = "open" ? 1 : 0}, {"device": $split(topic, "/")[1]}]', tot: "jsonata" }], x: 590, y: 80, wires: [["alarm-door-log"]] },
  { id: "alarm-door-log", type: "influxdb out", influxdb: idb.id, name: "door log (door_events)", measurement: "door_events", precision: "", retentionPolicy: "", database: "", precisionV18FluxV20: "ms", retentionPolicyV18Flux: "", org: ORG, bucket: BUCKET, x: 820, y: 80, wires: [] },
  { id: "alarm-in-cmd", type: "mqtt in", name: "commands + saved state", topic: `${DEV}/alarm/+`, qos: "1", datatype: "utf8", broker: brk.id, nl: true, rap: true, rh: 0, inputs: 0, x: 150, y: y + 60, wires: [["alarm-fn"]] },
  { id: "alarm-fn", type: "function", name: "alarm logic", func: code, outputs: 4, timeout: 0, noerr: 0, initialize: "", finalize: "", libs: [],
    outputLabels: ["state", "buzzer", "phone (ntfy)", "log"], x: 400, y: y + 30, wires: [["alarm-out-state"], ["alarm-out-buzz"], ["alarm-ntfy-keep"], ["alarm-log"]] },
  { id: "alarm-ntfy-keep", type: "change", name: "keep alert for retries", rules: [{ t: "set", p: "ntfyBody", pt: "msg", to: "payload", tot: "msg" }], x: 560, y: y + 60, wires: [["alarm-ntfy"]] },
  { id: "alarm-out-state", type: "mqtt out", name: "alarm state (retained)", topic: "", qos: "1", retain: "", broker: brk.id, x: 680, y: y - 20, wires: [] },
  { id: "alarm-out-buzz", type: "mqtt out", name: "buzzer command", topic: "", qos: "1", retain: "false", broker: brk.id, x: 660, y: y + 20, wires: [] },
  { id: "alarm-ntfy", type: "http request", name: "ntfy → phone", method: "POST", ret: "obj", paytoqs: "ignore", url: NTFY_BASE, tls: "", persist: false, proxy: "", insecureHTTPParser: false,
    authType: "basic", senderr: false, headers: [], credentials: { user: NTFY_USER, password: pass }, x: 760, y: y + 60, wires: [["alarm-ntfy-dbg", "alarm-ntfy-check"]] },
  { id: "alarm-ntfy-check", type: "function", name: "alert delivery check", func: delivery, outputs: 2, timeout: 0, noerr: 0, initialize: "", finalize: "", libs: [], outputLabels: ["retry/notice", "log"], x: 980, y: y + 100, wires: [["alarm-ntfy-keep"], ["alarm-log"]] },
  { id: "alarm-ntfy-dbg", type: "debug", name: "ntfy reply", active: true, tosidebar: true, console: false, tostatus: true, complete: "statusCode", targetType: "msg", statusVal: "statusCode", statusType: "msg", x: 860, y: y + 60, wires: [] },
  { id: "alarm-cmd-tick", type: "inject", name: "every 2 s", props: [], repeat: "2", crontab: "", once: true, onceDelay: "3", topic: "", x: 140, y: y + 180, wires: [["alarm-cmd-url"]] },
  { id: "alarm-cmd-url", type: "change", name: "poll since last command",
    // first poll after a (re)start: remember "now", so older button presses are skipped but none are lost between polls
    rules: [{ t: "set", p: "cmdSince", pt: "flow", to: '$flowContext("cmdSince") ? $flowContext("cmdSince") : $string($floor($millis()/1000))', tot: "jsonata" },
            { t: "set", p: "url", pt: "msg", to: `"${NTFY_BASE}/${CMD_TOPIC}/json?poll=1&since=" & $flowContext("cmdSince")`, tot: "jsonata" }],
    x: 340, y: y + 180, wires: [["alarm-cmd-get"]] },
  { id: "alarm-cmd-get", type: "http request", name: "read phone buttons (ntfy)", method: "GET", ret: "txt", paytoqs: "ignore", url: "", tls: "", persist: false, proxy: "", insecureHTTPParser: false,
    authType: "basic", senderr: false, headers: [], credentials: { user: NTFY_USER, password: pass }, x: 570, y: y + 180, wires: [["alarm-cmd-parse"]] },
  { id: "alarm-cmd-parse", type: "function", name: "command reader", func: reader, outputs: 2, timeout: 0, noerr: 0, initialize: "", finalize: "", libs: [],
    outputLabels: ["command", "phone note"], x: 790, y: y + 180, wires: [["alarm-cmd-out"], ["alarm-ntfy-keep"]] },
  { id: "alarm-cmd-out", type: "mqtt out", name: "command → alarm", topic: "", qos: "1", retain: "false", broker: brk.id, x: 990, y: y + 170, wires: [] },
  { id: "alarm-sched-tick", type: "inject", name: "every minute", props: [], repeat: "60", crontab: "", once: true, onceDelay: "5", topic: "", x: 140, y: y + 260, wires: [["alarm-sched"]] },
  { id: "alarm-sched-away", type: "mqtt in", name: "Away on/off (calendar)", topic: `${DEV}/schedule/away`, qos: "1", datatype: "utf8", broker: brk.id, nl: false, rap: true, rh: 0, inputs: 0, x: 170, y: y + 300, wires: [["alarm-sched"]] },
  { id: "alarm-sched", type: "function", name: NIGHT_FROM === NIGHT_TO ? "schedule (Away topic only)" : `schedule (nightly ${NIGHT_FROM}:00-${NIGHT_TO}:00, and Away topic)`, func: schedule, outputs: 1, timeout: 0, noerr: 0, initialize: "", finalize: "", libs: [], x: 440, y: y + 280, wires: [["alarm-cmd-out"]] },
  { id: "alarm-away-tick", type: "inject", name: "every 5 min", props: [], repeat: "300", crontab: "", once: true, onceDelay: "10", topic: "", x: 140, y: y + 360, wires: [["alarm-away-fn"]] },
  { id: "alarm-away-fn", type: "function", name: "away check (calendar URL)", func: awayCheck, outputs: 2, timeout: 0, noerr: 0, initialize: "", finalize: "", libs: [], outputLabels: ["request / away on-off", "phone note"], x: 380, y: y + 360, wires: [["alarm-away-route"], ["alarm-ntfy-keep"]] },
  { id: "alarm-away-route", type: "switch", name: "ask, or pass on", property: "stage", propertyType: "msg", rules: [{ t: "eq", v: "answer", vt: "str" }, { t: "else" }], checkall: "false", repair: false, outputs: 2, x: 600, y: y + 360, wires: [["alarm-away-get"], ["alarm-away-out"]] },
  { id: "alarm-away-get", type: "http request", name: "ask the calendar URL", method: "use", ret: "obj", paytoqs: "ignore", url: "", tls: "", persist: false, proxy: "", insecureHTTPParser: false, authType: "", senderr: false, headers: [], x: 810, y: y + 340, wires: [["alarm-away-fn"]] },
  { id: "alarm-away-out", type: "mqtt out", name: "away on/off (retained)", topic: "", qos: "1", retain: "", broker: brk.id, x: 820, y: y + 390, wires: [] },
  { id: "alarm-log", type: "influxdb out", influxdb: idb.id, name: "door_events", measurement: "door_events", precision: "", retentionPolicy: "", database: "", precisionV18FluxV20: "ms", retentionPolicyV18Flux: "", org: ORG, bucket: BUCKET, x: 660, y: y + 100, wires: [] },
];
const env = [{ name: "DEV", type: "str", value: DEV }, { name: "EXIT_S", type: "num", value: EXIT_S }, { name: "ENTRY_S", type: "num", value: ENTRY_S }, { name: "NIGHT_FROM", type: "num", value: NIGHT_FROM }, { name: "NIGHT_TO", type: "num", value: NIGHT_TO }, { name: "NTFY_TOPIC", type: "str", value: NTFY_TOPIC }, { name: "NTFY_CMD_URL", type: "str", value: `${NTFY_PUBLIC}/${CMD_TOPIC}` }, { name: "NTFY_BUTTON_TOKEN", type: "cred", value: "" }, { name: "AWAY_URL", type: "cred", value: "" }];
await call("PUT", `/flow/${tab.id}`, { ...flow, env, credentials: { NTFY_BUTTON_TOKEN: btnToken, AWAY_URL: awayUrl }, info: "Door alarm project (projects/door-alarm). Top: door open/close log. Below: the alarm state machine (function 'alarm logic'), buzzer and ntfy alerts.", nodes: [...keep, ...nodes] });
console.log(`deployed ${nodes.length} door-alarm nodes for ${DEV} on tab "door alarm" (kept ${keep.length} of yours)`);
