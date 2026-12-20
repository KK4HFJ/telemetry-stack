import { listen } from "./clients/mqtt.js";
import { errMsg } from "./http.js";
import type { Clients, Pipeline } from "./inventory.js";

export type StageName = "mqtt" | "node-red" | "influxdb" | "grafana";
export type StageStatus = "ok" | "fail" | "warn" | "skipped" | "unknown";

export interface StageResult {
  stage: StageName;
  status: StageStatus;
  detail: string;
}

export interface CheckResult {
  pipeline: string;
  healthy: boolean;
  brokenStage?: StageName;
  summary: string;
  stages: StageResult[];
}

/** Check each stage in turn and name the first one that is broken. */
export async function checkPipeline(c: Clients, p: Pipeline, listenSeconds: number): Promise<CheckResult> {
  const stages: StageResult[] = [
    await checkMqtt(c, p, listenSeconds),
    checkNodeRed(c, p),
    checkInflux(p),
    await checkGrafana(c, p),
  ];
  return { pipeline: p.id, ...verdict(stages) };
}

async function checkMqtt(c: Clients, p: Pipeline, listenSeconds: number): Promise<StageResult> {
  const topics = [...new Set(p.inputs?.length ? p.inputs.map((x) => x.topic) : p.topic ? [p.topic] : [])];
  if (!topics.length) return { stage: "mqtt", status: "skipped", detail: "No MQTT topic known: no Node-RED flow feeds this measurement." };
  if (!c.cfg.mqtt) return { stage: "mqtt", status: "skipped", detail: "MQTT not configured (MQTT_URL)." };
  if (listenSeconds <= 0) return { stage: "mqtt", status: "skipped", detail: "listen_s is 0." };
  const mqttCfg = c.cfg.mqtt;
  // All inputs are listened to at the same time, so several topics take no longer than one.
  const results = await Promise.all(topics.map(async (topic) => {
    try {
      const msgs = await listen(mqttCfg, topic, listenSeconds * 1000, 20);
      return { topic, msgs, error: undefined as string | undefined };
    } catch (e) {
      return { topic, msgs: [] as Awaited<ReturnType<typeof listen>>, error: errMsg(e) };
    }
  }));
  const parts: string[] = [];
  let anyLive = false, anyRetained = false, allFailed = true;
  for (const r of results) {
    if (r.error) { parts.push(`${r.topic}: ${r.error}`); continue; }
    allFailed = false;
    const live = r.msgs.filter((m) => !m.retained);
    if (live.length) { anyLive = true; parts.push(`${live.length} live message(s) on ${r.topic}. Last: ${live[live.length - 1].payload.slice(0, 120)}`); }
    else if (r.msgs.length) { anyRetained = true; parts.push(`only retained on ${r.topic}: ${r.msgs[0].payload.slice(0, 120)}`); }
    else parts.push(`nothing on ${r.topic}`);
  }
  const span = ` (${listenSeconds}s)`;
  if (allFailed) return { stage: "mqtt", status: "fail", detail: parts.join("; ") };
  if (anyLive) return { stage: "mqtt", status: "ok", detail: parts.join("; ") + span };
  if (anyRetained) return { stage: "mqtt", status: "warn", detail: `${parts.join("; ")}${span}. The publisher may be offline, or it publishes less often than every ${listenSeconds}s.` };
  return { stage: "mqtt", status: "warn", detail: `${parts.join("; ")}${span}. The device may be offline, or it publishes less often than that.` };
}

function checkNodeRed(c: Clients, p: Pipeline): StageResult {
  if (!c.nodered) return { stage: "node-red", status: "skipped", detail: "Node-RED not configured (NODERED_URL)." };
  const links = p._links?.length ? p._links : p._link ? [p._link] : [];
  if (!links.length) return { stage: "node-red", status: "skipped", detail: "No Node-RED flow writes this measurement." };
  const broken: string[] = [];
  const okPaths: string[] = [];
  for (const l of links) {
    if (l.flow.disabled) broken.push(`flow tab "${l.flow.label}" is disabled (input ${l.topic})`);
    else if (l.disabledLabels.length) broken.push(`disabled node(s) on the ${l.topic} path: ${l.disabledLabels.join(", ")}`);
    else okPaths.push(`"${l.flow.label}": mqtt in (${l.topic}) → ${l.path.length - 2} node(s) → ${l.influxNode.type} (${l.measurement || "msg.measurement"})`);
  }
  const tail = " Runtime node errors aren't visible through the Admin API; check the Node-RED debug sidebar if data stops here.";
  if (broken.length && !okPaths.length) return { stage: "node-red", status: "fail", detail: `${broken.join("; ")}.` };
  if (broken.length) return { stage: "node-red", status: "warn", detail: `${okPaths.length} of ${links.length} path(s) enabled. Broken: ${broken.join("; ")}.${tail}` };
  return { stage: "node-red", status: "ok", detail: `${okPaths.length === 1 ? "Flow " : `${okPaths.length} paths, all enabled: `}${okPaths.join("; ")}.${okPaths.length === 1 ? " All enabled." : ""}${tail}` };
}

function checkInflux(p: Pipeline): StageResult {
  const r = influxStatus(p);
  const extra = p.notes.filter((n) => /bucket|no data for/i.test(n));
  if (extra.length && r.status !== "ok") r.detail += ` ${extra.join(" ")}`;
  return r;
}

function influxStatus(p: Pipeline): StageResult {
  switch (p.status) {
    case "ok":
      return { stage: "influxdb", status: "ok", detail: `Last point ${fmtAge(p.ageSeconds)} ago in ${p.bucket}/${p.measurement}.` };
    case "stale":
      return { stage: "influxdb", status: "fail", detail: `Stale: last point ${fmtAge(p.ageSeconds)} ago (${p.lastSeen}) in ${p.bucket}/${p.measurement}.` };
    case "no-data":
      return { stage: "influxdb", status: "fail", detail: `No points for ${p.measurement} in ${p.bucket ?? "any bucket"} in the lookback window.` };
    default:
      return { stage: "influxdb", status: "unknown", detail: "InfluxDB not configured or not reachable." };
  }
}

async function checkGrafana(c: Clients, p: Pipeline): Promise<StageResult> {
  if (!c.grafana) return { stage: "grafana", status: "skipped", detail: "Grafana not configured (GRAFANA_URL, GRAFANA_TOKEN)." };
  const refs = (p._panelRefs ?? []).slice(0, 5);
  if (!refs.length) return { stage: "grafana", status: "warn", detail: `No panel queries ${p.measurement}.` };
  const parts: string[] = [];
  const emptyPanels: string[] = [];
  let ok = 0;
  for (const r of refs) {
    if (!r.datasourceUid) {
      parts.push(`"${r.panel}": datasource unknown, not run`);
      continue;
    }
    try {
      const rows = await c.grafana.runTarget(r.target, r.datasourceUid, "now-6h");
      if (rows > 0) ok++;
      else emptyPanels.push(`"${r.panel}"${unknownFieldHint(r.target, p)}`);
      parts.push(`"${r.panel}" (${r.dashboard}): ${rows} row(s) in last 6h`);
    } catch (e) {
      const vars = JSON.stringify(r.target).includes("${") || JSON.stringify(r.target).includes("$__") ? " (uses dashboard variables, which this check can't fill in)" : "";
      parts.push(`"${r.panel}": query error${vars}: ${errMsg(e).slice(0, 150)}`);
    }
  }
  // Any empty panel is a failure, even if others work: that's the "this panel went flat" case.
  if (emptyPanels.length) {
    return { stage: "grafana", status: "fail", detail: `Empty: ${emptyPanels.join(", ")}. ${parts.join("; ")}` };
  }
  return { stage: "grafana", status: ok ? "ok" : "unknown", detail: parts.join("; ") };
}

/** If an empty panel filters on a field the measurement doesn't have, say so. */
export function unknownFieldHint(target: Record<string, unknown>, p: Pick<Pipeline, "fields">): string {
  if (!p.fields.length) return "";
  const known = new Set(p.fields.map((f) => f.name));
  const text = JSON.stringify(target);
  const asked = [...text.matchAll(/_field\s*==\s*\\?"([^"\\]+)\\?"/g)].map((m) => m[1]);
  const missing = asked.filter((f) => !known.has(f));
  return missing.length ? ` (queries field ${missing.map((f) => `"${f}"`).join(", ")}, which doesn't exist; fields are ${[...known].join(", ")})` : "";
}

/** Turn stage results into a single verdict, blaming the most upstream failure. */
export function verdict(stages: StageResult[]): Omit<CheckResult, "pipeline" | "stages"> & { stages: StageResult[] } {
  const by = Object.fromEntries(stages.map((s) => [s.stage, s])) as Record<StageName, StageResult>;
  const mqttLive = by.mqtt.status === "ok";
  const mqttQuiet = by.mqtt.status === "warn" || by.mqtt.status === "fail";
  const influxBad = by.influxdb.status === "fail";

  let brokenStage: StageName | undefined;
  let summary: string;

  if (by.mqtt.status === "fail") {
    brokenStage = "mqtt";
    summary = "Can't reach the MQTT broker.";
  } else if (by["node-red"].status === "fail") {
    brokenStage = "node-red";
    summary = `${by["node-red"].detail} Nothing on this path reaches InfluxDB.`;
  } else if (influxBad && mqttLive) {
    brokenStage = "node-red";
    summary = "Messages arrive on MQTT but don't reach InfluxDB. Likely causes: the InfluxDB node's bucket, connection or token, or an error in the flow. Check the Node-RED debug log.";
  } else if (influxBad && mqttQuiet) {
    brokenStage = "mqtt";
    summary = "No live MQTT messages and InfluxDB is stale: the device or publisher upstream has probably stopped sending.";
  } else if (influxBad) {
    brokenStage = "influxdb";
    summary = "InfluxDB has no recent data; MQTT wasn't checked, so the break could be anywhere upstream.";
  } else if (by.grafana.status === "fail") {
    brokenStage = "grafana";
    const empty = /^Empty: (.*?)\. /.exec(by.grafana.detail)?.[1];
    summary = `InfluxDB has fresh data but ${empty ? `panel ${empty} returns` : "the panel query returns"} nothing: check the panel's query, field name or time range.`;
  } else if (by.influxdb.status === "unknown") {
    summary = "Not enough configured to judge: InfluxDB is the stage that decides freshness.";
  } else {
    summary = "Healthy: data is flowing and fresh.";
    if (by.mqtt.status === "warn") summary += " (MQTT was quiet during the listen window, but InfluxDB is fresh, so the device likely publishes less often.)";
  }
  return { healthy: !brokenStage && by.influxdb.status === "ok", brokenStage, summary, stages };
}

export function fmtAge(s?: number): string {
  if (s === undefined) return "?";
  if (s < 90) return `${s}s`;
  if (s < 5400) return `${Math.round(s / 60)}m`;
  if (s < 172800) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}
