#!/usr/bin/env bash
# Builds the standalone telemetry-mcp npm package in release/npm/: one bundled file, no dependencies,
# its own README (mcp/README.md). Check it with: cd release/npm && npm pack --dry-run
# Publish (the maintainer, logged in to npm): cd release/npm && npm publish
set -euo pipefail
cd "$(dirname "$0")/.."
npm run --silent bundle
out=release/npm
rm -rf "$out" && mkdir -p "$out"
cp bundle/telemetry-mcp.mjs "$out/"
cp mcp/README.md LICENSE "$out/"
node -e '
const root = require("./package.json");
const pkg = {
  name: "telemetry-mcp",
  version: root.version,
  description: "Read-only MCP server that lets an AI assistant see an MQTT → Node-RED → InfluxDB → Grafana pipeline as one thing",
  keywords: ["mcp", "model-context-protocol", "mqtt", "node-red", "influxdb", "grafana", "home-automation", "iot", "telemetry"],
  license: "MIT",
  type: "module",
  bin: { "telemetry-mcp": "telemetry-mcp.mjs" },
  files: ["telemetry-mcp.mjs", "README.md", "LICENSE"],
  engines: { node: ">=20" },
  repository: { type: "git", url: "git+https://github.com/KK4HFJ/telemetry-stack.git", directory: "mcp" },
  homepage: "https://github.com/KK4HFJ/telemetry-stack/tree/main/mcp#readme",
  bugs: "https://github.com/KK4HFJ/telemetry-stack/issues",
  mcpName: "io.github.KK4HFJ/telemetry-mcp",
};
require("fs").writeFileSync(process.argv[1], JSON.stringify(pkg, null, 2) + "\n");
' "$out/package.json"
# the registry entry carries the same version
node -e '
const fs = require("fs"), v = require("./package.json").version, p = "mcp/server.json";
const s = JSON.parse(fs.readFileSync(p, "utf8"));
s.version = v; for (const k of s.packages) { if (k.registryType === "npm") k.version = v; else k.identifier = k.identifier.replace(/:[^:]+$/, ":" + v); }
fs.writeFileSync(p, JSON.stringify(s, null, 2) + "\n");'
echo "$out: telemetry-mcp $(node -p 'require("./package.json").version') ($(du -h "$out/telemetry-mcp.mjs" | cut -f1)); mcp/server.json updated"
