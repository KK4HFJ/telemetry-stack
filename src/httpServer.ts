import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Config } from "./config.js";
import { createServer } from "./server.js";

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/**
 * Why HTTP mode may not start, or undefined if it may. Without a token anyone who can reach
 * the port can read the pipelines, so that is allowed only on this computer.
 */
export function httpRefusal(host: string, token?: string): string | undefined {
  if (token || LOOPBACK.has(host)) return undefined;
  return (
    `refusing to serve HTTP on ${host} without a token. Set TELEMETRY_HTTP_TOKEN, ` +
    "or set TELEMETRY_HTTP_HOST=127.0.0.1 to serve this computer only."
  );
}

/**
 * Serve MCP over Streamable HTTP at /mcp, stateless: every request gets a fresh
 * server and transport, so there's no session state to leak or expire.
 * If a token is set, requests must send "Authorization: Bearer <token>".
 */
export function startHttp(cfg: Config, port: number, host: string, token?: string) {
  const expected = token ? Buffer.from(`Bearer ${token}`) : undefined;
  const authorized = (req: IncomingMessage) => {
    if (!expected) return true;
    const got = Buffer.from(req.headers.authorization ?? "");
    return got.length === expected.length && timingSafeEqual(got, expected);
  };

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  };

  const http = createHttpServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path === "/healthz") return send(res, 200, { ok: true, name: "telemetry-mcp" });
    if (path !== "/mcp") return send(res, 404, { error: "Not found. The MCP endpoint is /mcp." });
    if (!authorized(req)) return send(res, 401, { error: "Missing or wrong bearer token." });
    if (req.method !== "POST") {
      // Stateless mode has no server-initiated stream to resume.
      return send(res, 405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
    }
    try {
      const server = createServer(cfg);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (e) {
      console.error("request failed:", e);
      if (!res.headersSent) send(res, 500, { jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
    }
  });

  http.listen(port, host);
  return http;
}
