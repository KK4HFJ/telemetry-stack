# telemetry-mcp

**Let your AI assistant see your home-automation data pipeline:** MQTT → Node-RED → InfluxDB →
Grafana, as one thing instead of four separate APIs.

Ask *"what's the shed temperature been doing this week?"* or *"why did this Grafana panel go
flat?"*. It finds the MQTT topic, the Node-RED flow, the InfluxDB measurement and the dashboard
panel for you, then checks each stage in turn and names the first one that's broken.

- **Read-only.** It can't publish, deploy, write or change anything in your stack. It's your
  assistant's eyes, so investigating can never break anything; making changes stays with you, or
  with scripts you can read (in [telemetry-stack](https://github.com/KK4HFJ/telemetry-stack), the
  install scripts the assistant runs with you).
- **Use what you run.** Every service is optional: give it only the ones you have.
- **No dependencies to install.** One file, Node.js 20 or newer. Or a Docker image.

<!-- mcp-name: io.github.KK4HFJ/telemetry-mcp -->

## Quick start

With Claude Code (give only the services you run; each is optional):

```bash
claude mcp add telemetry \
  -e MQTT_URL=mqtt://192.168.1.10:1883 -e MQTT_USERNAME=reader -e MQTT_PASSWORD=... \
  -e NODERED_URL=http://192.168.1.10:1880 \
  -e INFLUX_URL=http://192.168.1.10:8086 -e INFLUX_TOKEN=... -e INFLUX_ORG=home \
  -e GRAFANA_URL=http://192.168.1.10:3000 -e GRAFANA_TOKEN=... \
  -- npx -y telemetry-mcp
```

Any other MCP client, in its JSON config:

```json
{
  "mcpServers": {
    "telemetry": {
      "command": "npx",
      "args": ["-y", "telemetry-mcp"],
      "env": {
        "INFLUX_URL": "http://192.168.1.10:8086",
        "INFLUX_TOKEN": "your read-only token",
        "INFLUX_ORG": "home"
      }
    }
  }
}
```

With Docker instead of Node.js:

```bash
claude mcp add telemetry -- docker run -i --rm \
  -e INFLUX_URL=http://192.168.1.10:8086 -e INFLUX_TOKEN=... -e INFLUX_ORG=home \
  ghcr.io/kk4hfj/telemetry-mcp:latest
```

Then ask: *"Use the telemetry tools: what sensors do I have, and is anything stale?"*

## Settings

| Variable | For | Notes |
|---|---|---|
| `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD` | MQTT broker | `mqtt://host:1883`. A user that can only subscribe is enough |
| `NODERED_URL` | Node-RED Admin API | `http://host:1880` |
| `NODERED_TOKEN` or `NODERED_USERNAME` + `NODERED_PASSWORD` | Node-RED login | Only if `adminAuth` is on |
| `NODERED_HOST_HEADER` | Node-RED behind a reverse proxy | If you reach it by IP but the proxy routes by host name (e.g. `node-red.lan`) |
| `INFLUX_URL`, `INFLUX_TOKEN`, `INFLUX_ORG` | InfluxDB 2.x | All three needed. Use a **read-only** token |
| `INFLUX_BUCKETS` | | Comma-separated; empty = every non-system bucket |
| `INFLUX_LOOKBACK` | | How far back to look for each measurement's last point (default `30d`) |
| `GRAFANA_URL`, `GRAFANA_TOKEN` | Grafana | A service account token with the **Viewer** role |
| `TELEMETRY_STALE_AFTER` | | A pipeline is "stale" when its newest point is older than this (default `1h`) |
| `TELEMETRY_HTTP_TIMEOUT_MS` | | Per-request timeout (default `10000`) |
| `TELEMETRY_ENV_FILE` | | Read the settings from a `.env` file instead. Its values override inherited ones, so a leftover variable from another project can't redirect the server |

A service you leave out shows as "unconfigured", and the tools work with the rest.

## Tools

| Tool | What it does |
|---|---|
| `pipeline_inventory` | Every pipeline end to end, with fields, last-seen time and status (ok / stale / no-data). Start here |
| `sensor_describe` | One pipeline in full: topic, broker, flow path, fields with last values, panel links |
| `mqtt_topics` | Listens for a few seconds and lists active topics, message counts, retained flags and payload format |
| `mqtt_sample` | Samples one topic (wildcards allowed) and guesses its JSON fields |
| `sensor_query` | A sensor's history with min/max/mean/last/trend. You don't write Flux; the generated Flux is returned |
| `sensor_compare` | Several sensors lined up on the same time windows |
| `flux_query` | Raw Flux, as a fallback. Writes and outbound calls are rejected |
| `pipeline_check` | Checks MQTT → Node-RED → InfluxDB → Grafana and names the **first broken stage**, with evidence |
| `stale_sensors` | Pipelines that have gone quiet |

Resource: `telemetry://inventory`.

## How it finds your pipelines

- **Node-RED:** each `mqtt in` node is followed through its wires (and `link out` → `link in`
  jumps) to an `influxdb out` or `influxdb batch` node
  ([node-red-contrib-influxdb](https://flows.nodered.org/node/node-red-contrib-influxdb)). That
  gives topic → measurement → bucket.
- **InfluxDB:** one query per bucket fetches the last point of every measurement and field: the
  schema and how fresh it is.
- **Grafana:** panel queries are matched to measurements (Flux `r._measurement == "x"`, InfluxQL
  builder targets, raw `FROM x`).
- Measurements nothing in Node-RED writes (Telegraf, scripts, devices writing directly) still
  appear, as `influx-only` pipelines.

## Running it as a service (HTTP)

```bash
TELEMETRY_HTTP_PORT=3100 TELEMETRY_HTTP_TOKEN=<a long secret> npx -y telemetry-mcp
```

It serves MCP over Streamable HTTP at `/mcp` (stateless), with `GET /healthz` for health checks.
Clients must send `Authorization: Bearer <secret>`. Without `TELEMETRY_HTTP_TOKEN` it refuses to start,
unless `TELEMETRY_HTTP_HOST` is `127.0.0.1`, `::1` or `localhost`:

```bash
claude mcp add --transport http telemetry http://your-pi:3100/mcp --header "Authorization: Bearer YOUR-SECRET"
```

The Docker image does the same with `-p 3100:3100 -e TELEMETRY_HTTP_PORT=3100 -e TELEMETRY_HTTP_TOKEN=...`.

## Safety

- **Read-only.** No tool writes to MQTT, Node-RED, InfluxDB or Grafana.
- **Give it least-privilege logins:** a read-only InfluxDB token, a Grafana Viewer service
  account, an MQTT user that can only subscribe. Those are the real protection; the server's own
  checks are a second guard rail.
- `flux_query` rejects `to()`, `experimental.to`, `sql.to`, `http.post` and similar.
- Light on your Pi: one Node-RED call, one InfluxDB query per bucket and a few Grafana reads per
  inventory. MQTT is only touched when a tool listens.

## Want the whole stack?

telemetry-mcp comes from [telemetry-stack](https://github.com/KK4HFJ/telemetry-stack): a Raspberry
Pi package that installs Mosquitto, Node-RED, InfluxDB, Grafana and this server, plus sample
projects your AI assistant builds with you and explains back to you.

## License

MIT
