// Creates the starter flows in a fresh Node-RED. install.sh runs it inside the
// Node-RED container: docker compose exec -T nodered node /seed/seed.mjs
// Safe to run again: it does nothing if the "Sensors" tab already exists.
const env = process.env;
const BASE = "http://127.0.0.1:1880";
const PREFIX = env.TOPIC_PREFIX || "sensors";

async function waitForNodeRed() {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/auth/login`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("Node-RED did not start within 2 minutes");
}

async function api(token, method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Node-RED-API-Version": "v2",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : {};
}

await waitForNodeRed();

const login = await fetch(`${BASE}/auth/token`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    client_id: "node-red-admin",
    grant_type: "password",
    scope: "*",
    username: env.NODERED_ADMIN_USER || "admin",
    password: env.NODERED_ADMIN_PASSWORD,
  }),
});
if (!login.ok) throw new Error(`Node-RED login failed: ${login.status}`);
const { access_token: token } = await login.json();

const nodes = await api(token, "GET", "/nodes");
if (!nodes.some((m) => m.module === "node-red-contrib-influxdb")) {
  console.log("Installing node-red-contrib-influxdb...");
  await api(token, "POST", "/nodes", { module: "node-red-contrib-influxdb" });
}

const { rev, flows } = await api(token, "GET", "/flows");
if (flows.some((n) => n.type === "tab" && n.label === "Sensors")) {
  console.log("Starter flows already exist; nothing to do.");
  process.exit(0);
}

const broker = {
  id: "tstack-broker", type: "mqtt-broker", name: "Mosquitto", broker: "mosquitto", port: "1883",
  clientid: "", autoConnect: true, usetls: false, protocolVersion: "4", keepalive: "60", cleansession: true,
  credentials: { user: env.MQTT_STACK_USER || "stack", password: env.MQTT_STACK_PASSWORD },
};
const influx = {
  id: "tstack-influx", type: "influxdb", name: "InfluxDB", hostname: "influxdb", port: "8086", protocol: "http",
  database: "", usetls: false, influxdbVersion: "2.0", url: "http://influxdb:8086", timeout: "10", rejectUnauthorized: true,
  credentials: { token: env.INFLUX_WRITE_TOKEN },
};

const sensors = [
  { id: "tstack-tab", type: "tab", label: "Sensors", info:
    `Every device that publishes JSON to ${PREFIX}/<device>/env lands in InfluxDB (bucket ${env.INFLUX_BUCKET}, measurement env), tagged with its device name.` },
  { id: "tstack-in", z: "tstack-tab", type: "mqtt in", name: "sensor readings", topic: `${PREFIX}/+/env`, qos: "0",
    datatype: "utf8", broker: broker.id, nl: false, rap: true, rh: 0, inputs: 0, x: 140, y: 80, wires: [["tstack-json"]] },
  { id: "tstack-json", z: "tstack-tab", type: "json", name: "", property: "payload", action: "obj", pretty: false,
    x: 310, y: 80, wires: [["tstack-tag"]] },
  { id: "tstack-tag", z: "tstack-tab", type: "change", name: "tag device from topic",
    rules: [{ t: "set", p: "payload", pt: "msg", to: '[payload, {"device": $split(topic, "/")[1]}]', tot: "jsonata" }],
    x: 500, y: 80, wires: [["tstack-out"]] },
  { id: "tstack-out", z: "tstack-tab", type: "influxdb out", influxdb: influx.id, name: "write env", measurement: "env",
    precision: "", retentionPolicy: "", database: "", precisionV18FluxV20: "ms", retentionPolicyV18Flux: "",
    org: env.INFLUX_ORG || "home", bucket: env.INFLUX_BUCKET || "sensors", x: 700, y: 80, wires: [] },
  { id: "tstack-status", z: "tstack-tab", type: "mqtt in", name: "device status", topic: `${PREFIX}/+/status`, qos: "0",
    datatype: "utf8", broker: broker.id, nl: false, rap: true, rh: 0, inputs: 0, x: 140, y: 160, wires: [["tstack-debug"]] },
  { id: "tstack-debug", z: "tstack-tab", type: "debug", name: "status", active: true, tosidebar: true, complete: "true",
    x: 330, y: 160, wires: [] },
];

const demo = [
  { id: "tstack-demo-tab", type: "tab", label: "Demo sensor", info:
    `A pretend sensor so you can see data straight away. Disable this tab (or delete it) once real devices are publishing.` },
  { id: "tstack-demo-tick", z: "tstack-demo-tab", type: "inject", name: "every 15 s", repeat: "15", crontab: "",
    once: true, onceDelay: "5", topic: "", props: [{ p: "payload" }], payload: "", payloadType: "date",
    x: 140, y: 80, wires: [["tstack-demo-fn"]] },
  { id: "tstack-demo-fn", z: "tstack-demo-tab", type: "function", name: "fake reading", outputs: 1, noerr: 0,
    initialize: "", finalize: "", libs: [], x: 320, y: 80, wires: [["tstack-demo-out"]],
    func: [
      "const t = Date.now() / 600000;",
      "msg.payload = JSON.stringify({",
      "  temp_c: +(20 + 3 * Math.sin(t) + Math.random() * 0.3).toFixed(2),",
      "  humidity: +(50 + 8 * Math.cos(t) + Math.random()).toFixed(1),",
      "});",
      "return msg;",
    ].join("\n") },
  { id: "tstack-demo-out", z: "tstack-demo-tab", type: "mqtt out", name: "", topic: `${PREFIX}/demo/env`, qos: "0",
    retain: "false", broker: broker.id, x: 520, y: 80, wires: [] },
];

const add = [broker, influx, ...sensors, ...(env.DEMO_SENSOR === "no" ? [] : demo)];
await api(token, "POST", "/flows", { rev, flows: [...flows, ...add] });
console.log(`Created the Sensors flow${env.DEMO_SENSOR === "no" ? "" : " and the demo sensor"}.`);
