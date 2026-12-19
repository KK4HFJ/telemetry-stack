import { readFileSync } from "node:fs";

/**
 * Parse a .env file: KEY=value lines, # comments, optional single or double
 * quotes. No variable expansion.
 */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2];
    const q = v[0];
    if ((q === '"' || q === "'") && v.endsWith(q) && v.length >= 2) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "");
    out[m[1]] = v;
  }
  return out;
}

/**
 * Load TELEMETRY_ENV_FILE, if set, over the inherited environment. Unlike
 * `node --env-file`, the file wins: that keeps unrelated shell variables with
 * the same names (e.g. another project's INFLUX_URL) from leaking in.
 */
export function loadEnvFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const path = env.TELEMETRY_ENV_FILE;
  if (!path) return undefined;
  const vars = parseEnvFile(readFileSync(path, "utf8"));
  for (const [k, v] of Object.entries(vars)) env[k] = v;
  return path;
}
