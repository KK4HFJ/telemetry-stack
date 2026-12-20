import type { Config } from "./config.js";
import { durationMs } from "./config.js";
import { InfluxClient } from "./clients/influx.js";
import { NodeRedClient } from "./clients/nodered.js";
import { GrafanaClient, type GrafanaDashboard } from "./clients/grafana.js";
import { inferFlowLinks, panelsForMeasurement, slug, type FlowLink, type PanelRef } from "./lineage.js";
import { errMsg } from "./http.js";

export interface Clients {
  cfg: Config;
  influx?: InfluxClient;
  nodered?: NodeRedClient;
  grafana?: GrafanaClient;
}

export function makeClients(cfg: Config): Clients {
  return {
    cfg,
    influx: cfg.influx && new InfluxClient(cfg.influx, cfg.httpTimeoutMs),
    nodered: cfg.nodered && new NodeRedClient(cfg.nodered, cfg.httpTimeoutMs),
    grafana: cfg.grafana && new GrafanaClient(cfg.grafana, cfg.httpTimeoutMs),
  };
}

export type Status = "ok" | "stale" | "no-data" | "unknown";

export interface FieldInfo {
  name: string;
  lastValue: string;
  lastTime: string;
}

export interface Pipeline {
  id: string;
  /** "node-red" when an MQTT→InfluxDB flow was found, else "influx-only". */
  source: "node-red" | "influx-only";
  status: Status;
  measurement: string;
  bucket?: string;
  topic?: string;
  broker?: string;
  flow?: string;
  fields: FieldInfo[];
  lastSeen?: string;
  ageSeconds?: number;
  panels: { dashboard: string; panel: string; url: string }[];
  notes: string[];
  /** Every MQTT input that feeds this measurement (when more than one flow path writes it). */
  inputs?: { topic: string; broker?: string; flow: string }[];
  /** Internal: kept for pipeline_check, stripped from tool output. First path. */
  _link?: FlowLink;
  /** Internal: every flow path that writes this measurement. */
  _links?: FlowLink[];
  _panelRefs?: PanelRef[];
}

export interface Inventory {
  pipelines: Pipeline[];
  services: Record<"mqtt" | "nodered" | "influxdb" | "grafana", "ok" | "unconfigured" | string>;
  warnings: string[];
}

type SchemaKey = `${string}\u0000${string}`; // bucket \0 measurement

export async function buildInventory(c: Clients, now = Date.now()): Promise<Inventory> {
  const warnings: string[] = [];
  const services: Inventory["services"] = {
    mqtt: c.cfg.mqtt ? "ok" : "unconfigured",
    nodered: "unconfigured",
    influxdb: "unconfigured",
    grafana: "unconfigured",
  };

  // Fetch the three sources in parallel; each failure only degrades its stage.
  const [linksR, schemaR, dashR] = await Promise.allSettled([
    c.nodered ? c.nodered.flows().then((f) => inferFlowLinks(f.nodes)) : Promise.resolve(null),
    c.influx ? loadSchema(c.influx) : Promise.resolve(null),
    c.grafana ? c.grafana.dashboards() : Promise.resolve(null),
  ]);

  let links: FlowLink[] = [];
  if (linksR.status === "fulfilled" && linksR.value) {
    links = linksR.value;
    services.nodered = "ok";
  } else if (linksR.status === "rejected") {
    services.nodered = `error: ${errMsg(linksR.reason)}`;
    warnings.push(services.nodered);
  }

  let schema: Map<SchemaKey, FieldInfo[]> | null = null;
  let bucketNames: string[] = [];
  if (schemaR.status === "fulfilled" && schemaR.value) {
    schema = schemaR.value.map;
    bucketNames = schemaR.value.buckets;
    services.influxdb = "ok";
  } else if (schemaR.status === "rejected") {
    services.influxdb = `error: ${errMsg(schemaR.reason)}`;
    warnings.push(services.influxdb);
  }

  let dashboards: GrafanaDashboard[] = [];
  if (dashR.status === "fulfilled" && dashR.value) {
    dashboards = dashR.value;
    services.grafana = "ok";
  } else if (dashR.status === "rejected") {
    services.grafana = `error: ${errMsg(dashR.reason)}`;
    warnings.push(services.grafana);
  }

  const staleMs = durationMs(c.cfg.staleAfter);
  const covered = new Set<SchemaKey>();
  const pipelines: Pipeline[] = [];

  const findSchema = (measurement: string, bucket?: string): [string | undefined, FieldInfo[] | undefined] => {
    if (!schema) return [bucket, undefined];
    if (bucket) return [bucket, schema.get(`${bucket}\u0000${measurement}`)];
    for (const [k, v] of schema) {
      const [b, m] = k.split("\u0000");
      if (m === measurement) return [b, v];
    }
    return [undefined, undefined];
  };

  for (const l of links) {
    const notes: string[] = [];
    if (!l.measurement) notes.push("InfluxDB node takes msg.measurement at runtime; the measurement can't be read from the flow.");
    if (l.flow.disabled) notes.push(`Flow tab "${l.flow.label}" is disabled.`);
    if (l.disabledLabels.length) notes.push(`Disabled on the path: ${l.disabledLabels.join(", ")}.`);
    const [bucket, fields] = l.measurement ? findSchema(l.measurement, l.bucket) : [l.bucket, undefined];
    if (bucket && l.measurement) covered.add(`${bucket}\u0000${l.measurement}`);
    // The flow names a bucket with no data for this measurement: say why, and
    // claim the measurement's data in other buckets so it isn't listed twice.
    if (schema && l.measurement && l.bucket && !fields) {
      notes.push(
        bucketNames.includes(l.bucket)
          ? `No data for ${l.measurement} in bucket "${l.bucket}" in the last ${c.cfg.influx?.lookback}.`
          : `Bucket "${l.bucket}" doesn't exist in InfluxDB, so this flow's writes fail.`,
      );
      for (const [k, other] of schema) {
        const [b, m] = k.split("\u0000");
        if (m !== l.measurement || b === l.bucket) continue;
        covered.add(k);
        const last = other.map((f) => f.lastTime).sort().pop();
        notes.push(`${m} does have data in bucket "${b}" (last point ${last}). The flow's bucket may be wrong or recently changed.`);
      }
    }
    const refs = l.measurement ? panelsForMeasurement(dashboards, l.measurement) : [];
    pipelines.push(
      finish(
        {
          id: slug(l.measurement || l.topic),
          source: "node-red",
          measurement: l.measurement || "(dynamic)",
          bucket,
          topic: l.topic,
          broker: l.broker,
          flow: l.flow.label,
          fields: fields ?? [],
          panels: refs.map(toPanel),
          notes,
          _link: l,
          _links: [l],
          _panelRefs: refs,
        },
        schema !== null && !!l.measurement,
        staleMs,
        now,
      ),
    );
  }

  // Several flow paths can write one measurement (e.g. two mqtt in nodes wired to the same
  // influxdb out). That is one pipeline with several inputs, not several pipelines.
  mergeSameMeasurement(pipelines);

  for (const [key, fields] of schema ?? []) {
    if (covered.has(key)) continue;
    const [bucket, measurement] = key.split("\u0000");
    const refs = panelsForMeasurement(dashboards, measurement);
    pipelines.push(
      finish(
        {
          id: slug(measurement),
          source: "influx-only",
          measurement,
          bucket,
          fields,
          panels: refs.map(toPanel),
          notes: services.nodered !== "ok" ? [] : ["No Node-RED flow writes this measurement (Telegraf, a script or a device may)."],
          _panelRefs: refs,
        },
        true,
        staleMs,
        now,
      ),
    );
  }

  // Make ids unique: append the bucket, then a counter.
  const seen = new Map<string, number>();
  for (const p of pipelines) {
    if (pipelines.filter((q) => q.id === p.id).length > 1 && p.bucket) p.id = `${p.id}@${slug(p.bucket)}`;
    const n = seen.get(p.id) ?? 0;
    seen.set(p.id, n + 1);
    if (n) p.id = `${p.id}-${n + 1}`;
  }

  pipelines.sort((a, b) => a.id.localeCompare(b.id));
  return { pipelines, services, warnings };
}

function finish(
  p: Omit<Pipeline, "status" | "lastSeen" | "ageSeconds">,
  influxKnown: boolean,
  staleMs: number,
  now: number,
): Pipeline {
  const times = p.fields.map((f) => Date.parse(f.lastTime)).filter((t) => !Number.isNaN(t));
  const last = times.length ? Math.max(...times) : undefined;
  let status: Status = "unknown";
  if (influxKnown) status = last === undefined ? "no-data" : now - last > staleMs ? "stale" : "ok";
  return {
    ...p,
    status,
    lastSeen: last !== undefined ? new Date(last).toISOString() : undefined,
    ageSeconds: last !== undefined ? Math.round((now - last) / 1000) : undefined,
  };
}

const toPanel = (r: PanelRef) => ({ dashboard: r.dashboard, panel: r.panel, url: r.url });

async function loadSchema(influx: InfluxClient): Promise<{ map: Map<SchemaKey, FieldInfo[]>; buckets: string[] }> {
  const map = new Map<SchemaKey, FieldInfo[]>();
  const buckets = await influx.buckets();
  for (const b of buckets) {
    // Sequential on purpose: keeps load on a small Pi low.
    const points = await influx.lastPoints(b.name);
    for (const pt of points) {
      const key: SchemaKey = `${b.name}\u0000${pt.measurement}`;
      const list = map.get(key) ?? [];
      list.push({ name: pt.field, lastValue: pt.value, lastTime: pt.time });
      map.set(key, list);
    }
  }
  return { map, buckets: buckets.map((b) => b.name) };
}

/** Strip internal fields before returning a pipeline to the client. */
export function publicPipeline(p: Pipeline) {
  const { _link, _links, _panelRefs, ...rest } = p;
  return rest;
}

/** Merge node-red pipelines with the same bucket and (known) measurement into one, keeping every input. */
export function mergeSameMeasurement(pipelines: Pipeline[]): void {
  const byKey = new Map<string, Pipeline>();
  for (let i = 0; i < pipelines.length; i++) {
    const p = pipelines[i];
    if (p.source !== "node-red" || p.measurement === "(dynamic)") continue;
    const key = `${p.bucket ?? ""}\u0000${p.measurement}`;
    const first = byKey.get(key);
    if (!first) {
      byKey.set(key, p);
      continue;
    }
    first._links = [...(first._links ?? []), ...(p._links ?? [])];
    for (const n of p.notes) if (!first.notes.includes(n)) first.notes.push(n);
    pipelines.splice(i--, 1);
  }
  for (const p of byKey.values()) {
    const links = p._links ?? [];
    if (links.length < 2) continue;
    const seen = new Set<string>();
    p.inputs = [];
    for (const l of links) {
      const k = `${l.topic}\u0000${l.broker ?? ""}\u0000${l.flow.label}`;
      if (seen.has(k)) continue;
      seen.add(k);
      p.inputs.push({ topic: l.topic, broker: l.broker, flow: l.flow.label });
    }
    const flows = [...new Set(p.inputs.map((x) => x.flow))];
    p.flow = flows.join(", ");
    if (p.inputs.length > 1) p.notes.push(`${p.inputs.length} MQTT inputs feed this measurement: ${p.inputs.map((x) => x.topic).join(", ")}.`);
  }
}

/** Resolve a pipeline by id, measurement name or MQTT topic. */
export function resolvePipeline(inv: Inventory, ref: string): Pipeline {
  const r = ref.trim();
  const hit =
    inv.pipelines.find((p) => p.id === r) ??
    inv.pipelines.find((p) => p.measurement === r) ??
    inv.pipelines.find((p) => p.topic === r) ??
    inv.pipelines.find((p) => p.id.startsWith(slug(r)));
  if (!hit) {
    const ids = inv.pipelines.map((p) => p.id).slice(0, 30).join(", ");
    throw new Error(`No pipeline matches "${ref}". Known: ${ids || "(none)"}`);
  }
  return hit;
}
