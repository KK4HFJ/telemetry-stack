#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { loadEnvFile } from "./envfile.js";
import { createServer } from "./server.js";
import { httpRefusal, startHttp } from "./httpServer.js";

const VERSION = "0.2.0";
const envFile = loadEnvFile();
const cfg = loadConfig();

// stdout carries the protocol in stdio mode, so log to stderr only.
const on = Object.entries({ mqtt: cfg.mqtt, nodered: cfg.nodered, influxdb: cfg.influx, grafana: cfg.grafana })
  .map(([k, v]) => `${k}=${v ? "on" : "off"}`)
  .join(" ");

// HTTP mode: --http, or TELEMETRY_HTTP_PORT set (e.g. when run as a service on the Pi).
const httpPort = process.argv.includes("--http") || process.env.TELEMETRY_HTTP_PORT
  ? Number(process.env.TELEMETRY_HTTP_PORT ?? 3100)
  : undefined;

if (httpPort) {
  const host = process.env.TELEMETRY_HTTP_HOST ?? "0.0.0.0";
  const token = process.env.TELEMETRY_HTTP_TOKEN?.trim() || undefined;
  const refusal = httpRefusal(host, token);
  if (refusal) {
    console.error(`telemetry-mcp: ${refusal}`);
    process.exit(1);
  }
  startHttp(cfg, httpPort, host, token);
  console.error(
    `telemetry-mcp ${VERSION} (read-only) listening on http://${host}:${httpPort}/mcp ${token ? "with bearer token" : "WITHOUT auth"} ${on}`,
  );
} else {
  const server = createServer(cfg);
  await server.connect(new StdioServerTransport());
  console.error(`telemetry-mcp ${VERSION} ready (read-only) ${on}${envFile ? ` env-file=${envFile}` : ""}`);
}
