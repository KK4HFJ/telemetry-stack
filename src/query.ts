import { isFluxDuration } from "./config.js";
import { fluxString, type InfluxClient, type Row } from "./clients/influx.js";
import type { Pipeline } from "./inventory.js";

export type Agg = "mean" | "min" | "max" | "last" | "sum" | "count";

export interface QueryOptions {
  field?: string;
  range: string;
  every: string;
  agg: Agg;
  maxPoints: number;
}

export interface Stats {
  first: number;
  last: number;
  min: number;
  max: number;
  mean: number;
  change: number;
  trend: "rising" | "falling" | "flat";
}

export interface Series {
  field: string;
  tags: Record<string, string>;
  points: [string, number][];
  stats?: Stats;
}

const META_COLS = new Set(["_start", "_stop", "_time", "_value", "_measurement", "_field"]);

export function buildSensorFlux(bucket: string, measurement: string, o: QueryOptions): string {
  for (const [name, v] of [["range", o.range], ["every", o.every]] as const) {
    if (!isFluxDuration(v)) throw new Error(`${name} must be a duration like 15m, 24h or 7d (got "${v}")`);
  }
  const lines = [
    `import "types"`,
    `from(bucket: ${fluxString(bucket)})`,
    `  |> range(start: -${o.range})`,
    `  |> filter(fn: (r) => r._measurement == ${fluxString(measurement)})`,
  ];
  if (o.field) lines.push(`  |> filter(fn: (r) => r._field == ${fluxString(o.field)})`);
  // Numeric aggregates fail on string fields, so drop those unless we only want the last value.
  if (o.agg !== "last") lines.push(`  |> filter(fn: (r) => types.isNumeric(v: r._value))`);
  lines.push(`  |> aggregateWindow(every: ${o.every}, fn: ${o.agg}, createEmpty: false)`);
  return lines.join("\n");
}

/** Group Flux rows into one series per field + tag set, with summary stats. */
export function toSeries(rows: Row[], maxPoints: number): Series[] {
  const groups = new Map<string, Series>();
  for (const r of rows) {
    const tags: Record<string, string> = {};
    for (const [k, v] of Object.entries(r)) if (!META_COLS.has(k)) tags[k] = v;
    const key = JSON.stringify([r._field, tags]);
    let s = groups.get(key);
    if (!s) groups.set(key, (s = { field: r._field, tags, points: [] }));
    const v = Number(r._value);
    if (r._time && !Number.isNaN(v)) s.points.push([r._time, v]);
  }
  const out = [...groups.values()];
  for (const s of out) {
    s.points.sort((a, b) => a[0].localeCompare(b[0]));
    s.stats = stats(s.points.map((p) => p[1]));
    s.points = thin(s.points, maxPoints);
  }
  return out;
}

export function stats(values: number[]): Stats | undefined {
  if (!values.length) return undefined;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const first = values[0];
  const last = values[values.length - 1];
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const change = last - first;
  const span = max - min;
  const trend = span === 0 || Math.abs(change) < 0.1 * span ? "flat" : change > 0 ? "rising" : "falling";
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return { first: r(first), last: r(last), min: r(min), max: r(max), mean: r(mean), change: r(change), trend };
}

/** Keep at most n points, evenly spaced, always keeping the last one. */
export function thin<T>(points: T[], n: number): T[] {
  if (points.length <= n || n < 2) return points;
  const step = (points.length - 1) / (n - 1);
  return Array.from({ length: n }, (_, i) => points[Math.round(i * step)]);
}

export async function querySensor(influx: InfluxClient, p: Pipeline, o: QueryOptions) {
  if (!p.bucket || p.measurement === "(dynamic)") {
    throw new Error(`Pipeline "${p.id}" has no known bucket/measurement in InfluxDB yet.`);
  }
  if (o.field && p.fields.length && !p.fields.some((f) => f.name === o.field)) {
    throw new Error(`Field "${o.field}" not in ${p.measurement}. Fields: ${p.fields.map((f) => f.name).join(", ")}`);
  }
  const flux = buildSensorFlux(p.bucket, p.measurement, o);
  const series = toSeries(await influx.query(flux), o.maxPoints);
  return { pipeline: p.id, bucket: p.bucket, measurement: p.measurement, range: o.range, every: o.every, agg: o.agg, series, flux };
}

/** Line several series up on shared timestamps: rows of {time, label: value}. */
export function alignSeries(labelled: { label: string; points: [string, number][] }[], maxRows: number) {
  const rows = new Map<string, Record<string, number | string>>();
  for (const { label, points } of labelled) {
    for (const [t, v] of points) {
      const row = rows.get(t) ?? { time: t };
      row[label] = v;
      rows.set(t, row);
    }
  }
  const sorted = [...rows.values()].sort((a, b) => String(a.time).localeCompare(String(b.time)));
  return thin(sorted, maxRows);
}
