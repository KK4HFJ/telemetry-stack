// Patch the out node of one Node-RED flow tab, for failure testing.
// Usage: node scripts/nr-patch.mjs <flowId> '<json props to merge into the influxdb out node>'
import http from "node:http";
// NR_URL (default http://127.0.0.1:1880) and, behind a reverse proxy, NR_HOST (the Host header).
const NR = (process.env.NR_URL || "http://127.0.0.1:1880").replace(/\/$/, "");
const [flowId, patchJson] = process.argv.slice(2);
const call = (method, path, body) => new Promise((ok, bad) => {
  const data = body ? JSON.stringify(body) : undefined;
  const r = http.request(`${NR}${path}`, { method, timeout: 15000, headers: { ...(process.env.NR_HOST ? { Host: process.env.NR_HOST } : {}), Accept: "application/json", ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}) } },
    (s) => { let d = ""; s.on("data", (c) => (d += c)); s.on("end", () => (s.statusCode < 300 ? ok(d ? JSON.parse(d) : {}) : bad(new Error(`${s.statusCode} ${d}`)))); });
  r.on("error", bad); r.end(data);
});
const flow = await call("GET", `/flow/${flowId}`);
const node = flow.nodes.find((n) => n.type === "influxdb out");
Object.assign(node, JSON.parse(patchJson));
for (const [k, v] of Object.entries(node)) if (v === null) delete node[k];
await call("PUT", `/flow/${flowId}`, flow);
const after = (await call("GET", `/flow/${flowId}`)).nodes.find((n) => n.type === "influxdb out");
console.log("out node now:", JSON.stringify({ d: after.d ?? false, bucket: after.bucket, measurement: after.measurement }));
