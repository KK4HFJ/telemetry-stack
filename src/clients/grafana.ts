import type { GrafanaConfig } from "../config.js";
import { httpRequest } from "../http.js";

export interface GrafanaPanel {
  id: number;
  title?: string;
  type?: string;
  datasource?: { uid?: string; type?: string } | string | null;
  targets?: Record<string, unknown>[];
  panels?: GrafanaPanel[];
}

export interface GrafanaDashboard {
  uid: string;
  title: string;
  url: string;
  panels: GrafanaPanel[];
}

export class GrafanaClient {
  constructor(private cfg: GrafanaConfig, private timeoutMs: number) {}

  private get headers() {
    return { Authorization: `Bearer ${this.cfg.token}`, "Content-Type": "application/json" };
  }

  private async get<T>(path: string): Promise<T> {
    const res = await httpRequest("grafana", `${this.cfg.url}${path}`, {
      headers: this.headers,
      timeoutMs: this.timeoutMs,
    });
    return (await res.json()) as T;
  }

  async dashboards(): Promise<GrafanaDashboard[]> {
    const hits = await this.get<{ uid: string; title: string; url: string }[]>(
      "/api/search?type=dash-db&limit=500",
    );
    const out: GrafanaDashboard[] = [];
    for (const h of hits) {
      const d = await this.get<{ dashboard: { panels?: GrafanaPanel[] } }>(
        `/api/dashboards/uid/${encodeURIComponent(h.uid)}`,
      );
      out.push({ uid: h.uid, title: h.title, url: `${this.cfg.url}${h.url}`, panels: flattenPanels(d.dashboard.panels ?? []) });
    }
    return out;
  }

  async datasources(): Promise<{ uid: string; name: string; type: string; isDefault: boolean }[]> {
    return this.get("/api/datasources");
  }

  /**
   * Run one panel target through Grafana's query API and count returned rows.
   * Dashboard template variables are not expanded, so queries that use them
   * may fail; callers report that as "unknown" rather than broken.
   */
  async runTarget(target: Record<string, unknown>, datasourceUid: string, from = "now-1h"): Promise<number> {
    const res = await httpRequest("grafana", `${this.cfg.url}/api/ds/query`, {
      method: "POST",
      headers: this.headers,
      body: JSON.stringify({
        from,
        to: "now",
        queries: [{ ...target, refId: "A", datasource: { uid: datasourceUid } }],
      }),
      timeoutMs: this.timeoutMs,
    });
    const body = (await res.json()) as {
      results?: Record<string, { error?: string; frames?: { data?: { values?: unknown[][] } }[] }>;
    };
    const r = body.results?.A;
    if (r?.error) throw new Error(r.error);
    let rows = 0;
    for (const f of r?.frames ?? []) rows += f.data?.values?.[0]?.length ?? 0;
    return rows;
  }
}

/** Rows can nest panels; return a flat list of leaf panels. */
export function flattenPanels(panels: GrafanaPanel[]): GrafanaPanel[] {
  const out: GrafanaPanel[] = [];
  for (const p of panels) {
    if (p.type === "row") out.push(...flattenPanels(p.panels ?? []));
    else out.push(p);
  }
  return out;
}
