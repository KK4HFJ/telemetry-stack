/**
 * Lineage inference: turn raw Node-RED flows, InfluxDB schema and Grafana
 * dashboards into "pipelines" (MQTT topic → flow → measurement → panels).
 * Pure functions only, so they can be tested against fixtures.
 */
import type { NrNode } from "./clients/nodered.js";
import type { GrafanaDashboard } from "./clients/grafana.js";

/** Node types from node-red-contrib-influxdb that write to InfluxDB. */
const INFLUX_OUT_TYPES = new Set(["influxdb out", "influxdb batch"]);

export interface FlowLink {
  /** Subscribe topic of the "mqtt in" node, may hold wildcards. */
  topic: string;
  broker?: string;
  flow: { id: string; label: string; disabled: boolean };
  mqttNode: { id: string; name?: string; disabled: boolean };
  influxNode: { id: string; name?: string; disabled: boolean; type: string };
  /** Empty when the node takes msg.measurement at runtime. */
  measurement: string;
  bucket?: string;
  /** Every node id on the path, mqtt in → influx out. */
  path: string[];
  /** Node ids on the path that are disabled. */
  disabledOnPath: string[];
  /** Same nodes as readable labels, e.g. 'influxdb out "write test reading"'. */
  disabledLabels: string[];
}

/**
 * Follow wires (and link out → link in jumps) from every "mqtt in" node and
 * report each InfluxDB output it can reach.
 */
export function inferFlowLinks(nodes: NrNode[]): FlowLink[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const tabs = new Map(nodes.filter((n) => n.type === "tab").map((n) => [n.id, n]));
  const isDisabled = (n: NrNode) => n.d === true || n.disabled === true;
  const links: FlowLink[] = [];

  for (const start of nodes.filter((n) => n.type === "mqtt in")) {
    // Breadth-first search, remembering the path to each node.
    const prev = new Map<string, string | null>([[start.id, null]]);
    const queue = [start.id];
    while (queue.length) {
      const id = queue.shift()!;
      const node = byId.get(id);
      if (!node) continue;

      if (INFLUX_OUT_TYPES.has(node.type)) {
        const path: string[] = [];
        for (let cur: string | null = id; cur; cur = prev.get(cur) ?? null) path.unshift(cur);
        const tab = tabs.get(start.z ?? "");
        const brokerNode = byId.get(String(start.broker ?? ""));
        const influxCfg = byId.get(String(node.influxdb ?? ""));
        links.push({
          topic: String(start.topic ?? ""),
          broker: brokerNode ? `${brokerNode.broker ?? ""}:${brokerNode.port ?? ""}` : undefined,
          flow: {
            id: tab?.id ?? start.z ?? "",
            label: String(tab?.label ?? "(subflow)"),
            disabled: tab ? isDisabled(tab) : false,
          },
          mqttNode: { id: start.id, name: start.name || undefined, disabled: isDisabled(start) },
          influxNode: { id: node.id, name: node.name || undefined, disabled: isDisabled(node), type: node.type },
          measurement: String(node.measurement ?? ""),
          bucket: String(node.bucket ?? influxCfg?.bucket ?? "") || undefined,
          path,
          disabledOnPath: path.filter((p) => {
            const n = byId.get(p);
            return n ? isDisabled(n) : false;
          }),
          disabledLabels: path
            .map((p) => byId.get(p))
            .filter((n): n is NrNode => !!n && isDisabled(n))
            .map((n) => `${n.type}${n.name ? ` "${n.name}"` : ""} (${n.id})`),
        });
        continue; // an output node is a sink
      }

      const next: string[] = (node.wires ?? []).flat();
      if (node.type === "link out" && Array.isArray(node.links)) next.push(...node.links);
      for (const n of next) {
        if (!prev.has(n)) {
          prev.set(n, id);
          queue.push(n);
        }
      }
    }
  }
  return links;
}

export interface PanelRef {
  dashboard: string;
  dashboardUid: string;
  panelId: number;
  panel: string;
  url: string;
  datasourceUid?: string;
  target: Record<string, unknown>;
}

/**
 * Find Grafana panels whose queries mention a measurement. Matches Flux
 * (r._measurement == "x"), InfluxQL builder targets (measurement: "x"),
 * raw InfluxQL (FROM "x" / FROM x) and SQL (FROM x).
 */
export function panelsForMeasurement(dashboards: GrafanaDashboard[], measurement: string): PanelRef[] {
  const esc = measurement.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`_measurement\\s*==\\s*"${esc}"`),
    new RegExp(`\\bFROM\\s+(?:"[^"]*"\\.)*"?${esc}"?(?![\\w.])`, "i"),
  ];
  const refs: PanelRef[] = [];
  for (const d of dashboards) {
    for (const p of d.panels) {
      for (const t of p.targets ?? []) {
        const builderMatch = t.measurement === measurement;
        const text = [t.query, t.rawSql, t.rawQuery === true ? t.query : undefined]
          .filter((x): x is string => typeof x === "string")
          .join("\n");
        if (builderMatch || patterns.some((re) => re.test(text))) {
          const ds = (t.datasource ?? p.datasource) as { uid?: string } | string | null | undefined;
          refs.push({
            dashboard: d.title,
            dashboardUid: d.uid,
            panelId: p.id,
            panel: p.title ?? `panel ${p.id}`,
            url: `${d.url}?viewPanel=${p.id}`,
            datasourceUid: typeof ds === "object" && ds ? ds.uid : undefined,
            target: t,
          });
          break; // one ref per panel
        }
      }
    }
  }
  return refs;
}

export const slug = (s: string) =>
  s.toLowerCase().replace(/[#+]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "pipeline";
