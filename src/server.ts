import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Config } from "./config.js";
import { assertReadOnlyFlux } from "./clients/influx.js";
import { inferShape, listen, type MqttMessage } from "./clients/mqtt.js";
import { buildInventory, makeClients, publicPipeline, resolvePipeline } from "./inventory.js";
import { alignSeries, querySensor, type Agg } from "./query.js";
import { checkPipeline, fmtAge } from "./check.js";
import { errMsg } from "./http.js";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: true } as const;
const AGG = z.enum(["mean", "min", "max", "last", "sum", "count"]);

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] });
const fail = (e: unknown) => ({ content: [{ type: "text" as const, text: `Error: ${errMsg(e)}` }], isError: true });

/** Wrap a handler so thrown errors come back as tool errors, not protocol errors. */
const safe =
  <A>(fn: (a: A) => Promise<unknown>) =>
  async (a: A) => {
    try {
      return json(await fn(a));
    } catch (e) {
      return fail(e);
    }
  };

export function createServer(cfg: Config): McpServer {
  const c = makeClients(cfg);
  const server = new McpServer({ name: "telemetry-mcp", version: "0.2.0" });

  const needInflux = () => {
    if (!c.influx) throw new Error("InfluxDB isn't configured. Set INFLUX_URL, INFLUX_TOKEN and INFLUX_ORG.");
    return c.influx;
  };
  const needMqtt = () => {
    if (!cfg.mqtt) throw new Error("MQTT isn't configured. Set MQTT_URL (and MQTT_USERNAME/MQTT_PASSWORD if the broker needs them).");
    return cfg.mqtt;
  };

  // ── Discover ────────────────────────────────────────────────────────────

  server.registerTool(
    "pipeline_inventory",
    {
      title: "Pipeline inventory",
      description:
        "List every telemetry pipeline end to end: MQTT topic → Node-RED flow → InfluxDB measurement → Grafana panels, " +
        "with each one's fields, last-seen time and status (ok, stale, no-data, unknown). Start here.",
      inputSchema: {
        status: z.enum(["all", "ok", "stale", "no-data", "unknown"]).default("all").describe("Only return pipelines with this status."),
      },
      annotations: READ_ONLY,
    },
    safe(async ({ status }) => {
      const inv = await buildInventory(c);
      const list = inv.pipelines.filter((p) => status === "all" || p.status === status);
      return {
        services: inv.services,
        warnings: inv.warnings,
        staleAfter: cfg.staleAfter,
        count: list.length,
        pipelines: list.map((p) => ({
          id: p.id,
          status: p.status,
          lastSeen: p.lastSeen ? `${p.lastSeen} (${fmtAge(p.ageSeconds)} ago)` : undefined,
          topic: p.topic,
          inputs: p.inputs && p.inputs.length > 1 ? p.inputs.map((x) => x.topic) : undefined,
          flow: p.flow,
          bucket: p.bucket,
          measurement: p.measurement,
          fields: p.fields.map((f) => f.name),
          panels: p.panels.map((x) => `${x.dashboard} / ${x.panel}`),
          notes: p.notes.length ? p.notes : undefined,
        })),
      };
    }),
  );

  server.registerTool(
    "sensor_describe",
    {
      title: "Describe a sensor",
      description: "Full detail for one pipeline: topic, broker, flow, bucket, measurement, every field with its last value, and links to its Grafana panels.",
      inputSchema: { pipeline: z.string().describe("Pipeline id from pipeline_inventory, a measurement name, or an MQTT topic.") },
      annotations: READ_ONLY,
    },
    safe(async ({ pipeline }) => {
      const inv = await buildInventory(c);
      const p = resolvePipeline(inv, pipeline);
      const out: Record<string, unknown> = publicPipeline(p);
      const links = p._links?.length ? p._links : p._link ? [p._link] : [];
      if (links.length === 1) out.flowPath = { flowId: links[0].flow.id, nodeIds: links[0].path, influxNode: links[0].influxNode };
      else if (links.length > 1) out.flowPaths = links.map((l) => ({ topic: l.topic, flowId: l.flow.id, nodeIds: l.path, influxNode: l.influxNode }));
      return out;
    }),
  );

  server.registerTool(
    "mqtt_topics",
    {
      title: "Active MQTT topics",
      description: "Listen on the broker for a few seconds and list the topics seen, with message counts, whether they're retained, the last payload and its format.",
      inputSchema: {
        prefix: z.string().optional().describe('Topic prefix to listen under, e.g. "home/shed". Default: everything (#).'),
        listen_s: z.number().int().min(1).max(60).default(10),
        max_messages: z.number().int().min(1).max(5000).default(1000),
      },
      annotations: READ_ONLY,
    },
    safe(async ({ prefix, listen_s, max_messages }) => {
      const filter = prefix ? `${prefix.replace(/\/?#?$/, "")}/#` : "#";
      const msgs = await listen(needMqtt(), filter, listen_s * 1000, max_messages);
      const byTopic = new Map<string, MqttMessage[]>();
      for (const m of msgs) byTopic.set(m.topic, [...(byTopic.get(m.topic) ?? []), m]);
      return {
        filter,
        listenedSeconds: listen_s,
        totalMessages: msgs.length,
        truncated: msgs.length >= max_messages,
        topics: [...byTopic.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([topic, ms]) => ({
            topic,
            messages: ms.length,
            retainedOnly: ms.every((m) => m.retained),
            lastPayload: ms[ms.length - 1].payload.slice(0, 200),
            shape: inferShape(ms.map((m) => m.payload)),
          })),
      };
    }),
  );

  server.registerTool(
    "mqtt_sample",
    {
      title: "Sample an MQTT topic",
      description: "Subscribe to a topic (wildcards allowed) for a few seconds and return the messages plus the guessed payload format and JSON fields.",
      inputSchema: {
        topic: z.string().min(1),
        listen_s: z.number().int().min(1).max(60).default(10),
        max: z.number().int().min(1).max(500).default(50),
      },
      annotations: READ_ONLY,
    },
    safe(async ({ topic, listen_s, max }) => {
      const msgs = await listen(needMqtt(), topic, listen_s * 1000, max);
      return {
        topic,
        listenedSeconds: listen_s,
        count: msgs.length,
        live: msgs.filter((m) => !m.retained).length,
        shape: inferShape(msgs.map((m) => m.payload)),
        messages: msgs,
      };
    }),
  );

  // ── Query ───────────────────────────────────────────────────────────────

  server.registerTool(
    "sensor_query",
    {
      title: "Query a sensor",
      description:
        "Read a sensor's history without writing Flux. Returns downsampled points per field (and tag set) plus min, max, mean, last and trend. " +
        "The generated Flux is included so you can reuse it.",
      inputSchema: {
        pipeline: z.string().describe("Pipeline id, measurement name or MQTT topic."),
        field: z.string().optional().describe("Only this field. Default: all numeric fields."),
        range: z.string().default("24h").describe("How far back, e.g. 1h, 24h, 7d."),
        every: z.string().default("15m").describe("Window size for aggregation, e.g. 1m, 15m, 1h."),
        agg: AGG.default("mean"),
        max_points: z.number().int().min(2).max(2000).default(200).describe("Cap on points per series."),
      },
      annotations: READ_ONLY,
    },
    safe(async ({ pipeline, field, range, every, agg, max_points }) => {
      const influx = needInflux();
      const p = resolvePipeline(await buildInventory(c), pipeline);
      return querySensor(influx, p, { field, range, every, agg: agg as Agg, maxPoints: max_points });
    }),
  );

  server.registerTool(
    "sensor_compare",
    {
      title: "Compare sensors",
      description: 'Line several sensors up on the same time windows, e.g. indoor vs outdoor temperature. Use "pipeline:field" to pick a field.',
      inputSchema: {
        sensors: z.array(z.string()).min(2).max(8).describe('Each "pipeline" or "pipeline:field".'),
        range: z.string().default("24h"),
        every: z.string().default("1h"),
        agg: AGG.default("mean"),
        max_rows: z.number().int().min(2).max(2000).default(200),
      },
      annotations: READ_ONLY,
    },
    safe(async ({ sensors, range, every, agg, max_rows }) => {
      const influx = needInflux();
      const inv = await buildInventory(c);
      const labelled: { label: string; points: [string, number][] }[] = [];
      const summary: Record<string, unknown> = {};
      for (const s of sensors) {
        const idx = s.lastIndexOf(":");
        const [ref, field] = idx > 0 ? [s.slice(0, idx), s.slice(idx + 1)] : [s, undefined];
        const p = resolvePipeline(inv, ref);
        const r = await querySensor(influx, p, { field, range, every, agg: agg as Agg, maxPoints: 100000 });
        for (const series of r.series) {
          const tagPart = Object.entries(series.tags).map(([k, v]) => `${k}=${v}`).join(",");
          const label = `${p.id}.${series.field}${tagPart ? `{${tagPart}}` : ""}`;
          labelled.push({ label, points: series.points });
          summary[label] = series.stats;
        }
      }
      return { range, every, agg, stats: summary, rows: alignSeries(labelled, max_rows) };
    }),
  );

  server.registerTool(
    "flux_query",
    {
      title: "Run a Flux query",
      description:
        "Fallback for anything sensor_query can't do. Read-only: queries that write (to(), experimental.to, sql.to) or call out (http.post…) are rejected. " +
        "Use a read-only InfluxDB token for real protection.",
      inputSchema: {
        query: z.string().min(1),
        max_rows: z.number().int().min(1).max(5000).default(500),
      },
      annotations: READ_ONLY,
    },
    safe(async ({ query, max_rows }) => {
      assertReadOnlyFlux(query);
      const rows = await needInflux().query(query);
      return { rowCount: rows.length, truncated: rows.length > max_rows, rows: rows.slice(0, max_rows) };
    }),
  );

  // ── Diagnose ────────────────────────────────────────────────────────────

  server.registerTool(
    "pipeline_check",
    {
      title: "Check a pipeline",
      description:
        "Walk one pipeline stage by stage (MQTT message arriving? → Node-RED flow enabled? → InfluxDB fresh? → Grafana panel returning rows?) " +
        "and report the first broken stage with evidence. Use this for 'why did this panel go flat?'.",
      inputSchema: {
        pipeline: z.string().describe("Pipeline id, measurement name or MQTT topic."),
        listen_s: z.number().int().min(0).max(120).default(15).describe("Seconds to listen on MQTT. 0 skips the MQTT stage."),
        stale_after: z.string().optional().describe("Treat data older than this as stale, e.g. 2m for a sensor that publishes every 15s. Default: TELEMETRY_STALE_AFTER (1h)."),
      },
      annotations: READ_ONLY,
    },
    safe(async ({ pipeline, listen_s, stale_after }) => {
      const cc = stale_after ? { ...c, cfg: { ...cfg, staleAfter: stale_after } } : c;
      const inv = await buildInventory(cc);
      return checkPipeline(cc, resolvePipeline(inv, pipeline), listen_s);
    }),
  );

  server.registerTool(
    "stale_sensors",
    {
      title: "Stale sensors",
      description: "List pipelines that have gone quiet: last point older than the threshold, or no data in the lookback window.",
      inputSchema: {
        threshold: z.string().optional().describe("Override the stale threshold, e.g. 30m, 6h. Default: TELEMETRY_STALE_AFTER (1h)."),
      },
      annotations: READ_ONLY,
    },
    safe(async ({ threshold }) => {
      const inv = await buildInventory(threshold ? { ...c, cfg: { ...cfg, staleAfter: threshold } } : c);
      if (inv.services.influxdb !== "ok") throw new Error(`InfluxDB is needed to judge freshness: ${inv.services.influxdb}`);
      const quiet = inv.pipelines.filter((p) => p.status === "stale" || p.status === "no-data");
      return {
        threshold: threshold ?? cfg.staleAfter,
        count: quiet.length,
        of: inv.pipelines.length,
        stale: quiet.map((p) => ({
          id: p.id,
          status: p.status,
          lastSeen: p.lastSeen,
          age: fmtAge(p.ageSeconds),
          topic: p.topic,
          flow: p.flow,
          hint: p.notes.find((n) => n.includes("disabled")) ?? "Run pipeline_check for the broken stage.",
        })),
      };
    }),
  );

  // ── Resource ────────────────────────────────────────────────────────────

  server.registerResource(
    "inventory",
    "telemetry://inventory",
    { title: "Telemetry inventory", description: "All pipelines and their status, as JSON.", mimeType: "application/json" },
    async (uri) => {
      const inv = await buildInventory(c);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify({ services: inv.services, warnings: inv.warnings, pipelines: inv.pipelines.map(publicPipeline) }, null, 1),
          },
        ],
      };
    },
  );

  return server;
}
