import mqtt from "mqtt";
import type { MqttConfig } from "../config.js";
import { ServiceError } from "../http.js";

export interface MqttMessage {
  topic: string;
  payload: string;
  retained: boolean;
  receivedAt: string;
}

/**
 * Subscribe for a fixed time and return what arrived. Retained messages show
 * up first and are flagged: they prove the topic exists, not that it is live.
 */
export async function listen(
  cfg: MqttConfig,
  topic: string,
  listenMs: number,
  max: number,
): Promise<MqttMessage[]> {
  const client = await mqtt.connectAsync(cfg.url, {
    username: cfg.username,
    password: cfg.password,
    clientId: `telemetry-mcp-${Math.random().toString(16).slice(2, 10)}`,
    connectTimeout: 8000,
    reconnectPeriod: 0,
    clean: true,
  }).catch((e: unknown) => {
    throw new ServiceError("mqtt", `connect to ${cfg.url} failed: ${e instanceof Error ? e.message : e}`);
  });

  const messages: MqttMessage[] = [];
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, listenMs);
      client.on("message", (t, buf, packet) => {
        messages.push({
          topic: t,
          payload: truncate(buf.toString("utf8"), 2000),
          retained: packet.retain,
          receivedAt: new Date().toISOString(),
        });
        if (messages.length >= max) {
          clearTimeout(timer);
          resolve();
        }
      });
      client.subscribeAsync(topic, { qos: 0 }).catch((e: unknown) => {
        clearTimeout(timer);
        reject(new ServiceError("mqtt", `subscribe to ${topic} failed: ${e instanceof Error ? e.message : e}`));
      });
    });
  } finally {
    await client.endAsync(true).catch(() => {});
  }
  return messages;
}

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export type FieldType = "number" | "string" | "boolean" | "object" | "array" | "null";

export interface PayloadShape {
  format: "json" | "number" | "boolean" | "text";
  fields?: Record<string, FieldType>;
}

/** Guess the payload format and, for JSON objects, the type of each top-level field. */
export function inferShape(payloads: string[]): PayloadShape {
  if (payloads.length === 0) return { format: "text" };
  const trimmed = payloads.map((p) => p.trim());
  if (trimmed.every((p) => p !== "" && !Number.isNaN(Number(p)))) return { format: "number" };
  if (trimmed.every((p) => /^(true|false|on|off)$/i.test(p))) return { format: "boolean" };

  const fields: Record<string, FieldType> = {};
  let json = 0;
  for (const p of trimmed) {
    try {
      const v = JSON.parse(p);
      if (v && typeof v === "object" && !Array.isArray(v)) {
        json++;
        for (const [k, val] of Object.entries(v)) fields[k] ??= typeOf(val);
      }
    } catch {
      /* not JSON */
    }
  }
  if (json === trimmed.length) return { format: "json", fields };
  return { format: "text" };
}

function typeOf(v: unknown): FieldType {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  const t = typeof v;
  return t === "number" || t === "string" || t === "boolean" ? t : "object";
}

/** MQTT wildcard match: "+" one level, "#" the rest. */
export function topicMatches(filter: string, topic: string): boolean {
  const f = filter.split("/");
  const t = topic.split("/");
  for (let i = 0; i < f.length; i++) {
    if (f[i] === "#") return true;
    if (i >= t.length) return false;
    if (f[i] !== "+" && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}
