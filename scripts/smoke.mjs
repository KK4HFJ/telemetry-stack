// Smoke test: start the built server over stdio, list tools, call a few.
// Usage: node scripts/smoke.mjs [toolName] [jsonArgs]   (env vars pass through)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({ command: process.execPath, args: ["dist/index.js"], env: process.env, stderr: "inherit" });
const client = new Client({ name: "smoke", version: "0" });
await client.connect(transport);
const { tools } = await client.listTools();
console.log("tools:", tools.map((t) => t.name).join(", "));
const calls = process.argv[2] ? [[process.argv[2], JSON.parse(process.argv[3] ?? "{}")]] : [["pipeline_inventory", {}]];
for (const [name, args] of calls) {
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 300000 });
  console.log(`\n── ${name}${r.isError ? " (error)" : ""}\n${r.content[0].text.slice(0, Number(process.env.SMOKE_MAX ?? 4000))}`);
}
await client.close();
