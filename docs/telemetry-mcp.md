# telemetry-mcp: the AI's window into your stack

An MCP server that treats your **MQTT → Node-RED → InfluxDB → Grafana** stack as one telemetry pipeline, not four separate APIs.

Ask *"what's the shed temperature been doing?"* or *"why did this panel go flat?"* and it finds the topic, flow, measurement and dashboard for you, then checks each stage in turn.

**Status:** 0.2, read-only. It can't change anything in your stack: it's the AI's eyes, so
investigating can never break anything. In telemetry-stack, building is done by the package's
install scripts, which the AI runs with the user and which log every change.

## Tools

| Tool | What it does |
|---|---|
| `pipeline_inventory` | Every pipeline end to end, with fields, last-seen time and status (ok / stale / no-data). Start here. |
| `sensor_describe` | One pipeline in full: topic, broker, flow path, fields with last values, panel links. |
| `mqtt_topics` | Listens for a few seconds and lists active topics, message counts, retained flags and payload format. |
| `mqtt_sample` | Samples one topic (wildcards allowed) and guesses its JSON fields. |
| `sensor_query` | A sensor's history with min/max/mean/last/trend. You don't write Flux, but the generated Flux is returned. |
| `sensor_compare` | Several sensors lined up on the same time windows. |
| `flux_query` | Raw Flux fallback. Writes and outbound calls are rejected. |
| `pipeline_check` | Checks MQTT → Node-RED → InfluxDB → Grafana and names the **first broken stage**, with evidence. |
| `stale_sensors` | Pipelines that have gone quiet. |

Resource: `telemetry://inventory`.

## How pipelines are found

- **Node-RED:** each `mqtt in` node is followed through wires and `link out` → `link in` jumps to any `influxdb out` / `influxdb batch` node ([node-red-contrib-influxdb](https://flows.nodered.org/node/node-red-contrib-influxdb)). That gives topic → measurement → bucket.
- **InfluxDB:** one query per bucket fetches the last point of every measurement/field. That provides the schema and the freshness.
- **Grafana:** panel queries are matched to measurements: Flux `r._measurement == "x"`, InfluxQL builder targets, and raw `FROM x`.
- Measurements no flow writes (Telegraf, scripts, devices writing directly) still show up, as `influx-only` pipelines.

## Setup

Requires Node 20+.

```bash
npm install
npm run build
cp .env.example .env   # fill in what you have
```

Add it to Claude Code:

```bash
claude mcp add telemetry -e INFLUX_URL=http://pi:8086 -e INFLUX_TOKEN=... -e INFLUX_ORG=home \
  -e MQTT_URL=mqtt://pi:1883 -e MQTT_USERNAME=... -e MQTT_PASSWORD=... \
  -e NODERED_URL=http://pi:1880 \
  -- node /path/to/telemetry-mcp/dist/index.js
```

Or in any MCP client's JSON config:

```json
{
  "mcpServers": {
    "telemetry": {
      "command": "node",
      "args": ["/path/to/telemetry-mcp/dist/index.js"],
      "env": { "INFLUX_URL": "http://pi:8086", "INFLUX_TOKEN": "…", "INFLUX_ORG": "home" }
    }
  }
}
```

Each service is optional. Configure only what you run.

### Settings in a file

Instead of `-e` flags, point `TELEMETRY_ENV_FILE` at a `.env` file:

```bash
claude mcp add telemetry -s user -e TELEMETRY_ENV_FILE=/path/to/telemetry-mcp/.env -- node /path/to/telemetry-mcp/dist/index.js
```

Values in the file override variables inherited from your shell. That's deliberate: a leftover `INFLUX_URL` from another project can't silently redirect the server.

### Behind a reverse proxy

If Node-RED is only reachable through Traefik/Caddy/nginx by host name, and you connect by IP, set `NODERED_HOST_HEADER` (e.g. `node-red.lan`).

## Safety

- **Read-only.** No tool writes to MQTT, Node-RED, InfluxDB or Grafana.
- **Use least-privilege credentials:** a read-only InfluxDB token, a Grafana service account with the Viewer role, and an MQTT user that can only subscribe.
- `flux_query` rejects `to()`, `experimental.to`, `sql.to`, `http.post` and similar. That's a guard rail, not a sandbox: the read-only token is the real protection.
- Load is light: one Node-RED call, one InfluxDB query per bucket, and Grafana dashboard reads per inventory. MQTT is only touched when a tool listens.

## Development

```bash
npm test                           # unit tests on fixtures (no services needed)
npm run build && node scripts/smoke.mjs                       # list tools + inventory, using env vars
node scripts/smoke.mjs pipeline_check '{"pipeline":"env"}'    # call any tool
```

## Roadmap

1. ✅ Discover + query + diagnose (read-only)
2. Build: `sensor_add` with plan → apply, `panel_add`, `alert_set`, `sensor_retire`, behind `--allow-write`
3. InfluxDB 3 (SQL), and Grafana SQL datasources (Postgres) for lineage
4. ✅ Streamable HTTP transport for remote use

## License

MIT

## Running on the Pi (HTTP mode) and the install package

telemetry-mcp can also run as a service and serve MCP over Streamable HTTP:

```bash
TELEMETRY_HTTP_PORT=3100 TELEMETRY_HTTP_TOKEN=<secret> node dist/index.js   # or: node dist/index.js --http
```

The endpoint is `/mcp` (stateless; `GET /healthz` for health checks). Clients
must send `Authorization: Bearer <secret>`. Without `TELEMETRY_HTTP_TOKEN` it refuses to start, unless
`TELEMETRY_HTTP_HOST` is `127.0.0.1`, `::1` or `localhost`.

`pi-stack/` is a complete Raspberry Pi install (Mosquitto, Node-RED, InfluxDB, Grafana and telemetry-mcp in
Docker, with logins, starter flows and a dashboard). Build the download with `scripts/make-package.sh`,
which writes `release/telemetry-stack-<version>.tar.gz`; see `pi-stack/README.md` for the user guide.

## License

MIT (see `../LICENSE`). The software the installer downloads (Mosquitto, Node-RED, InfluxDB, Grafana,
ntfy, n8n, PanelWorks, the Arduino ESP32 tools) keeps its own license. n8n in particular uses its
"Sustainable Use License", which allows running it for yourself.
