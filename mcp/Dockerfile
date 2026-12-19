# telemetry-mcp as a Docker image: one bundled file on Node.js, nothing else.
# Build from the repository root:  docker build -f mcp/Dockerfile -t telemetry-mcp .
# (the bundle comes from: npm run bundle)
# Run (stdio, for an MCP client):   docker run -i --rm -e INFLUX_URL=... telemetry-mcp
# Run as a service (HTTP):          docker run -d -p 3100:3100 -e TELEMETRY_HTTP_PORT=3100 -e TELEMETRY_HTTP_TOKEN=... telemetry-mcp
ARG BASE=node:22-alpine
FROM ${BASE}
LABEL io.modelcontextprotocol.server.name="io.github.KK4HFJ/telemetry-mcp" \
      org.opencontainers.image.source="https://github.com/KK4HFJ/telemetry-stack" \
      org.opencontainers.image.description="Read-only MCP server for MQTT, Node-RED, InfluxDB and Grafana pipelines" \
      org.opencontainers.image.licenses="MIT"
WORKDIR /app
COPY bundle/telemetry-mcp.mjs /app/telemetry-mcp.mjs
# run as uid 1000 ("node" in node:22-alpine), not root; a number works in any Node base image
USER 1000
EXPOSE 3100
ENTRYPOINT ["node", "/app/telemetry-mcp.mjs"]
