import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAnnotatedCsv, assertReadOnlyFlux, fluxString } from "../src/clients/influx.js";
import { inferShape, topicMatches } from "../src/clients/mqtt.js";
import { inferFlowLinks, panelsForMeasurement } from "../src/lineage.js";
import { buildSensorFlux, toSeries, stats, thin, alignSeries } from "../src/query.js";
import { verdict, type StageResult } from "../src/check.js";
import { durationMs } from "../src/config.js";
import { httpRefusal } from "../src/httpServer.js";
import type { NrNode } from "../src/clients/nodered.js";
import type { GrafanaDashboard } from "../src/clients/grafana.js";

// ── InfluxDB CSV ──────────────────────────────────────────────────────────

const CSV = [
  "#group,false,false,true,true,false,false",
  "#datatype,string,long,string,string,dateTime:RFC3339,double",
  "#default,_result,,,,,",
  ",result,table,_measurement,_field,_time,_value",
  ",,0,env,temp_c,2026-12-19T10:00:00Z,4.5",
  ",,0,env,temp_c,2026-12-19T10:15:00Z,5",
  "",
  "#group,false,false,true,true,false,false",
  "#datatype,string,long,string,string,dateTime:RFC3339,string",
  "#default,_result,,,,,",
  ",result,table,_measurement,_field,_time,_value",
  ',,1,env,note,2026-12-19T10:15:00Z,"door, open ""wide"""',
  "",
].join("\r\n");

test("parseAnnotatedCsv reads multiple tables and quoted cells", () => {
  const rows = parseAnnotatedCsv(CSV);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { _measurement: "env", _field: "temp_c", _time: "2026-12-19T10:00:00Z", _value: "4.5" });
  assert.equal(rows[2]._value, 'door, open "wide"');
});

test("fluxString escapes quotes, backslashes and interpolation", () => {
  assert.equal(fluxString('a"b\\c${x}'), '"a\\"b\\\\c\\${x}"');
});

test("assertReadOnlyFlux rejects writes and egress", () => {
  assert.doesNotThrow(() => assertReadOnlyFlux('from(bucket:"b") |> range(start:-1h)'));
  assert.throws(() => assertReadOnlyFlux('from(bucket:"b") |> range(start:-1h) |> to(bucket:"x")'));
  assert.throws(() => assertReadOnlyFlux('import "http"\nhttp.post(url:"x")'));
});

// ── MQTT ──────────────────────────────────────────────────────────────────

test("inferShape detects numbers, JSON fields and text", () => {
  assert.deepEqual(inferShape(["1.5", "2"]), { format: "number" });
  assert.deepEqual(inferShape(['{"t":1,"h":"x"}', '{"t":2,"ok":true}']), {
    format: "json",
    fields: { t: "number", h: "string", ok: "boolean" },
  });
  assert.deepEqual(inferShape(["hello"]), { format: "text" });
});

test("topicMatches handles + and #", () => {
  assert.ok(topicMatches("home/+/temp", "home/shed/temp"));
  assert.ok(topicMatches("home/#", "home/shed/temp"));
  assert.ok(!topicMatches("home/+", "home/shed/temp"));
});

// ── Lineage ───────────────────────────────────────────────────────────────

const FLOWS: NrNode[] = [
  { id: "tab1", type: "tab", label: "Shed sensors" },
  { id: "tab2", type: "tab", label: "Off", disabled: true },
  { id: "brk", type: "mqtt-broker", broker: "localhost", port: "1883" },
  { id: "idb", type: "influxdb", bucket: "homestead" },
  { id: "m1", type: "mqtt in", z: "tab1", topic: "home/shed/env", broker: "brk", wires: [["j1"]] },
  { id: "j1", type: "json", z: "tab1", wires: [["lo"]] },
  { id: "lo", type: "link out", z: "tab1", links: ["li"], wires: [] },
  { id: "li", type: "link in", z: "tab1", wires: [["c1"]] },
  { id: "c1", type: "change", z: "tab1", d: true, wires: [["o1", "dbg"]] },
  { id: "dbg", type: "debug", z: "tab1", wires: [] },
  { id: "o1", type: "influxdb out", z: "tab1", influxdb: "idb", measurement: "env", wires: [] },
  { id: "m2", type: "mqtt in", z: "tab2", topic: "home/well/#", broker: "brk", wires: [["o2"]] },
  { id: "o2", type: "influxdb out", z: "tab2", influxdb: "idb", measurement: "", bucket: "water", wires: [] },
];

test("inferFlowLinks follows wires and link nodes to InfluxDB outputs", () => {
  const links = inferFlowLinks(FLOWS);
  assert.equal(links.length, 2);
  const shed = links.find((l) => l.topic === "home/shed/env")!;
  assert.equal(shed.measurement, "env");
  assert.equal(shed.bucket, "homestead"); // from the config node
  assert.equal(shed.broker, "localhost:1883");
  assert.equal(shed.flow.label, "Shed sensors");
  assert.deepEqual(shed.path, ["m1", "j1", "lo", "li", "c1", "o1"]);
  assert.deepEqual(shed.disabledOnPath, ["c1"]);
  assert.deepEqual(shed.disabledLabels, ["change (c1)"]);

  const well = links.find((l) => l.topic === "home/well/#")!;
  assert.equal(well.measurement, "");
  assert.equal(well.bucket, "water"); // node-level bucket wins
  assert.equal(well.flow.disabled, true);
});

const DASHES: GrafanaDashboard[] = [
  {
    uid: "d1",
    title: "Homestead",
    url: "http://g/d/d1",
    panels: [
      { id: 1, title: "Shed temp", datasource: { uid: "ds1" }, targets: [{ query: 'from(bucket:"homestead") |> filter(fn:(r)=> r._measurement == "env")' }] },
      { id: 2, title: "Envelope", targets: [{ query: 'filter(fn:(r)=> r._measurement == "envelope")' }] },
      { id: 3, title: "Builder", targets: [{ measurement: "env", datasource: { uid: "ds2" } }] },
      { id: 4, title: "SQL", targets: [{ rawSql: 'SELECT * FROM "autogen"."env" WHERE $__timeFilter(time)' }] },
    ],
  },
];

test("panelsForMeasurement matches Flux, builder and SQL targets but not prefixes", () => {
  const refs = panelsForMeasurement(DASHES, "env");
  assert.deepEqual(refs.map((r) => r.panelId), [1, 3, 4]);
  assert.equal(refs[0].datasourceUid, "ds1");
  assert.equal(refs[1].datasourceUid, "ds2");
});

// ── Query helpers ─────────────────────────────────────────────────────────

test("buildSensorFlux validates durations and escapes names", () => {
  const flux = buildSensorFlux("home", 'we"ird', { range: "24h", every: "15m", agg: "mean", maxPoints: 100 });
  assert.match(flux, /range\(start: -24h\)/);
  assert.match(flux, /r\._measurement == "we\\"ird"/);
  assert.match(flux, /types\.isNumeric/);
  assert.throws(() => buildSensorFlux("b", "m", { range: "1h) |> drop(", every: "1m", agg: "mean", maxPoints: 2 }));
});

test("toSeries groups by field and tags and computes stats", () => {
  const rows = [
    { _time: "2026-12-19T10:00:00Z", _value: "1", _field: "t", _measurement: "env", room: "a" },
    { _time: "2026-12-19T10:15:00Z", _value: "3", _field: "t", _measurement: "env", room: "a" },
    { _time: "2026-12-19T10:00:00Z", _value: "9", _field: "t", _measurement: "env", room: "b" },
  ];
  const s = toSeries(rows, 100);
  assert.equal(s.length, 2);
  assert.deepEqual(s[0].tags, { room: "a" });
  assert.equal(s[0].stats?.trend, "rising");
  assert.equal(s[0].stats?.mean, 2);
});

test("stats, thin and alignSeries", () => {
  assert.equal(stats([5, 5, 5])?.trend, "flat");
  assert.equal(stats([3, 2, 1])?.trend, "falling");
  assert.deepEqual(thin([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4), [1, 4, 7, 10]);
  const rows = alignSeries(
    [
      { label: "a", points: [["t1", 1], ["t2", 2]] },
      { label: "b", points: [["t2", 20]] },
    ],
    10,
  );
  assert.deepEqual(rows, [{ time: "t1", a: 1 }, { time: "t2", a: 2, b: 20 }]);
});

test("durationMs", () => {
  assert.equal(durationMs("90s"), 90000);
  assert.equal(durationMs("1h"), 3600000);
  assert.throws(() => durationMs("soon"));
});

// ── Verdict ───────────────────────────────────────────────────────────────

const st = (mqtt: StageResult["status"], nr: StageResult["status"], idb: StageResult["status"], gf: StageResult["status"]): StageResult[] => [
  { stage: "mqtt", status: mqtt, detail: "" },
  { stage: "node-red", status: nr, detail: "" },
  { stage: "influxdb", status: idb, detail: "" },
  { stage: "grafana", status: gf, detail: "" },
];

test("verdict blames the right stage", () => {
  assert.equal(verdict(st("ok", "ok", "ok", "ok")).healthy, true);
  assert.equal(verdict(st("ok", "ok", "fail", "fail")).brokenStage, "node-red"); // arrives, not written
  assert.equal(verdict(st("warn", "ok", "fail", "fail")).brokenStage, "mqtt"); // device silent
  assert.equal(verdict(st("ok", "fail", "fail", "fail")).brokenStage, "node-red"); // disabled flow
  assert.equal(verdict(st("ok", "ok", "ok", "fail")).brokenStage, "grafana"); // panel query wrong
  assert.equal(verdict(st("skipped", "skipped", "fail", "skipped")).brokenStage, "influxdb");
  const quietButFresh = verdict(st("warn", "ok", "ok", "ok"));
  assert.equal(quietButFresh.healthy, true);
});

// ── Inventory with stub clients ─────────────────────────────────────────────

import { buildInventory, resolvePipeline, type Clients } from "../src/inventory.js";
import { loadConfig } from "../src/config.js";

function stubClients(outBucket: string): Clients {
  const flows: NrNode[] = [
    { id: "t", type: "tab", label: "Test" },
    { id: "m", type: "mqtt in", z: "t", topic: "lab/env", wires: [["o"]] },
    { id: "o", type: "influxdb out", z: "t", measurement: "env", bucket: outBucket, wires: [] },
  ];
  const now = new Date().toISOString();
  return {
    cfg: { ...loadConfig({}), influx: { url: "x", token: "x", org: "x", buckets: [], lookback: "30d" } },
    nodered: { flows: async () => ({ rev: "1", nodes: flows }) } as unknown as Clients["nodered"],
    influx: {
      buckets: async () => [{ name: "lab", id: "1", type: "user" }],
      lastPoints: async () => [{ measurement: "env", field: "t", time: now, value: "1" }],
    } as unknown as Clients["influx"],
  };
}

test("inventory links a flow to its measurement and freshness", async () => {
  const inv = await buildInventory(stubClients("lab"));
  assert.equal(inv.pipelines.length, 1);
  const p = inv.pipelines[0];
  assert.equal(p.source, "node-red");
  assert.equal(p.status, "ok");
  assert.equal(p.topic, "lab/env");
});

test("inventory keeps one pipeline and explains a wrong bucket", async () => {
  const inv = await buildInventory(stubClients("lab-missing"));
  assert.equal(inv.pipelines.length, 1, "the flow should claim the measurement's data in the other bucket");
  const p = resolvePipeline(inv, "env");
  assert.equal(p.source, "node-red");
  assert.equal(p.status, "no-data");
  assert.ok(p.notes.some((n) => n.includes("doesn't exist")));
  assert.ok(p.notes.some((n) => n.includes('bucket "lab"')));
});

import { unknownFieldHint } from "../src/check.js";

test("unknownFieldHint names a field the measurement doesn't have", () => {
  const p = { fields: [{ name: "temp_c", lastValue: "1", lastTime: "" }, { name: "humidity", lastValue: "1", lastTime: "" }] };
  assert.match(unknownFieldHint({ query: 'filter(fn: (r) => r._field == "temp_f")' }, p), /"temp_f", which doesn't exist/);
  assert.equal(unknownFieldHint({ query: 'filter(fn: (r) => r._field == "temp_c")' }, p), "");
});

import { parseEnvFile, loadEnvFile } from "../src/envfile.js";

test("parseEnvFile handles comments, quotes and export", () => {
  assert.deepEqual(parseEnvFile('# c\nA=1\nexport B="two words"\nC=x # trailing\nD=\'q#q\'\nbad line\n'), { A: "1", B: "two words", C: "x", D: "q#q" });
});

test("loadEnvFile overrides inherited variables", async () => {
  const { writeFileSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const f = join(mkdtempSync(join(tmpdir(), "tmcp-")), ".env");
  writeFileSync(f, "INFLUX_URL=http://file:8086\n");
  const env: NodeJS.ProcessEnv = { TELEMETRY_ENV_FILE: f, INFLUX_URL: "http://shell:8086" };
  loadEnvFile(env);
  assert.equal(env.INFLUX_URL, "http://file:8086");
});

test("several mqtt in nodes feeding one measurement make one pipeline with all inputs", async () => {
  // The door alarm's shape on the Pi: one topic for alarm state, plus two mqtt in nodes on the same door topic.
  const flows: NrNode[] = [
    { id: "t", type: "tab", label: "door alarm" },
    { id: "m1", type: "mqtt in", z: "t", topic: "lab/door1/alarm/+", broker: "b", wires: [["f"]] },
    { id: "m2", type: "mqtt in", z: "t", topic: "lab/door1/+", broker: "b", wires: [["f"]] },
    { id: "m3", type: "mqtt in", z: "t", topic: "lab/door1/+", broker: "b", wires: [["f2"]] },
    { id: "f", type: "function", z: "t", wires: [["o"]] },
    { id: "f2", type: "function", z: "t", wires: [["o"]] },
    { id: "o", type: "influxdb out", z: "t", measurement: "door_events", bucket: "lab", wires: [] },
  ];
  const now = new Date().toISOString();
  const c: Clients = {
    cfg: { ...loadConfig({}), influx: { url: "x", token: "x", org: "x", buckets: [], lookback: "30d" } },
    nodered: { flows: async () => ({ rev: "1", nodes: flows }) } as unknown as Clients["nodered"],
    influx: {
      buckets: async () => [{ name: "lab", id: "1", type: "user" }],
      lastPoints: async () => [{ measurement: "door_events", field: "open", time: now, value: "0" }],
    } as unknown as Clients["influx"],
  };
  const inv = await buildInventory(c);
  assert.equal(inv.pipelines.length, 1, "one measurement, one pipeline");
  const p = inv.pipelines[0];
  assert.equal(p.id, "door-events", "no @bucket or -2 suffix");
  assert.deepEqual(p.inputs?.map((x) => x.topic), ["lab/door1/alarm/+", "lab/door1/+"], "duplicate topics collapse");
  assert.equal(p._links?.length, 3, "every flow path is kept for pipeline_check");
  assert.ok(p.notes.some((n) => n.startsWith("2 MQTT inputs")));
});

// ── HTTP mode ─────────────────────────────────────────────────────────────

test("HTTP without a token is refused except on this computer", () => {
  for (const host of ["0.0.0.0", "::", "192.168.1.10", "pi.local"]) {
    assert.match(httpRefusal(host) ?? "", /TELEMETRY_HTTP_TOKEN/);
    assert.equal(httpRefusal(host, "secret"), undefined);
  }
  for (const host of ["127.0.0.1", "::1", "localhost"]) assert.equal(httpRefusal(host), undefined);
});
