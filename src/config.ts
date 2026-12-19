/**
 * Configuration from environment variables. Every service is optional: a stage
 * that is not configured is reported as "unconfigured" instead of failing.
 */

export interface MqttConfig {
  url: string;
  username?: string;
  password?: string;
}

export interface NodeRedConfig {
  url: string;
  /** Host header to send, for Node-RED behind a reverse proxy reached by IP. */
  hostHeader?: string;
  token?: string;
  username?: string;
  password?: string;
}

export interface InfluxConfig {
  url: string;
  token: string;
  org: string;
  /** Only look at these buckets. Empty = all non-system buckets. */
  buckets: string[];
  /** How far back to look for the last point of each measurement. */
  lookback: string;
}

export interface GrafanaConfig {
  url: string;
  token: string;
}

export interface Config {
  mqtt?: MqttConfig;
  nodered?: NodeRedConfig;
  influx?: InfluxConfig;
  grafana?: GrafanaConfig;
  /** Age after which a pipeline counts as stale, e.g. "1h". */
  staleAfter: string;
  /** Per-request timeout for HTTP calls, in milliseconds. */
  httpTimeoutMs: number;
}

const trimSlash = (u: string) => u.replace(/\/+$/, "");
const list = (v?: string) =>
  (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cfg: Config = {
    staleAfter: env.TELEMETRY_STALE_AFTER ?? "1h",
    httpTimeoutMs: Number(env.TELEMETRY_HTTP_TIMEOUT_MS ?? 10000),
  };

  if (env.MQTT_URL) {
    cfg.mqtt = {
      url: env.MQTT_URL,
      username: env.MQTT_USERNAME || undefined,
      password: env.MQTT_PASSWORD || undefined,
    };
  }

  if (env.NODERED_URL) {
    cfg.nodered = {
      url: trimSlash(env.NODERED_URL),
      hostHeader: env.NODERED_HOST_HEADER || undefined,
      token: env.NODERED_TOKEN || undefined,
      username: env.NODERED_USERNAME || undefined,
      password: env.NODERED_PASSWORD || undefined,
    };
  }

  if (env.INFLUX_URL && env.INFLUX_TOKEN && env.INFLUX_ORG) {
    cfg.influx = {
      url: trimSlash(env.INFLUX_URL),
      token: env.INFLUX_TOKEN,
      org: env.INFLUX_ORG,
      buckets: list(env.INFLUX_BUCKETS),
      lookback: env.INFLUX_LOOKBACK ?? "30d",
    };
  }

  if (env.GRAFANA_URL && env.GRAFANA_TOKEN) {
    cfg.grafana = { url: trimSlash(env.GRAFANA_URL), token: env.GRAFANA_TOKEN };
  }

  return cfg;
}

/** Parse "15m", "1h", "7d", "30s" into milliseconds. */
export function durationMs(d: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)$/.exec(d.trim());
  if (!m) throw new Error(`Bad duration "${d}" (use e.g. 30s, 15m, 1h, 7d)`);
  const n = Number(m[1]);
  const unit: Record<string, number> = {
    ms: 1, s: 1e3, m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3,
  };
  return n * unit[m[2]];
}

/** True if the string is a safe Flux duration literal like 15m or 24h. */
export function isFluxDuration(d: string): boolean {
  return /^\d+(ms|s|m|h|d|w|mo|y)$/.test(d.trim());
}
