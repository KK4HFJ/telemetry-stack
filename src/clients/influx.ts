import type { InfluxConfig } from "../config.js";
import { httpRequest } from "../http.js";

export type Row = Record<string, string>;

/**
 * Parse InfluxDB v2 annotated CSV. Results may contain several tables, each
 * with its own header line, separated by blank lines. Annotation rows start
 * with "#". Returns every data row as a column→string map.
 */
export function parseAnnotatedCsv(text: string): Row[] {
  const rows: Row[] = [];
  let header: string[] | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine.trim() === "") {
      header = null; // a blank line ends a table
      continue;
    }
    if (rawLine.startsWith("#")) continue;
    const cells = splitCsvLine(rawLine);
    if (!header) {
      header = cells;
      continue;
    }
    const row: Row = {};
    header.forEach((h, i) => {
      if (h !== "" && h !== "result" && h !== "table") row[h] = cells[i] ?? "";
    });
    rows.push(row);
  }
  return rows;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** Quote a string as a Flux string literal. */
export const fluxString = (s: string) =>
  `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$\{/g, "\\${")}"`;

/**
 * Best-effort guard for the flux_query escape hatch. The real protection is a
 * read-only token; this only stops the obvious write and egress functions.
 */
export function assertReadOnlyFlux(q: string): void {
  const banned = [
    /\bto\s*\(/, /\bexperimental\.to\b/, /\bsql\.to\b/, /\bhttp\.post\b/,
    /\bmqtt\.to\b/, /\bslack\./, /\bpagerduty\./, /\bdelete\b\s*\(/,
  ];
  for (const re of banned) {
    if (re.test(q)) throw new Error(`Query rejected: ${re} looks like a write or outbound call. flux_query is read-only.`);
  }
}

export interface Bucket {
  name: string;
  id: string;
  type: string;
}

export class InfluxClient {
  constructor(private cfg: InfluxConfig, private timeoutMs: number) {}

  private headers(extra: Record<string, string> = {}) {
    return { Authorization: `Token ${this.cfg.token}`, ...extra };
  }

  async query(flux: string): Promise<Row[]> {
    const url = `${this.cfg.url}/api/v2/query?org=${encodeURIComponent(this.cfg.org)}`;
    const res = await httpRequest("influxdb", url, {
      method: "POST",
      headers: this.headers({
        "Content-Type": "application/vnd.flux",
        Accept: "application/csv",
      }),
      body: flux,
      timeoutMs: this.timeoutMs,
    });
    return parseAnnotatedCsv(await res.text());
  }

  async buckets(): Promise<Bucket[]> {
    const url = `${this.cfg.url}/api/v2/buckets?limit=100&org=${encodeURIComponent(this.cfg.org)}`;
    const res = await httpRequest("influxdb", url, { headers: this.headers(), timeoutMs: this.timeoutMs });
    const body = (await res.json()) as { buckets: Bucket[] };
    let list = body.buckets.filter((b) => b.type !== "system" && !b.name.startsWith("_"));
    if (this.cfg.buckets.length) list = list.filter((b) => this.cfg.buckets.includes(b.name));
    return list;
  }

  /**
   * Last point of every measurement/field in a bucket within the lookback.
   * One query per bucket: this doubles as schema discovery.
   */
  async lastPoints(bucket: string): Promise<{ measurement: string; field: string; time: string; value: string }[]> {
    const flux = `from(bucket: ${fluxString(bucket)})
  |> range(start: -${this.cfg.lookback})
  |> group(columns: ["_measurement", "_field"])
  |> last()
  |> keep(columns: ["_measurement", "_field", "_time", "_value"])`;
    const rows = await this.query(flux);
    return rows.map((r) => ({
      measurement: r._measurement,
      field: r._field,
      time: r._time,
      value: r._value,
    }));
  }

  get lookback() {
    return this.cfg.lookback;
  }
}
