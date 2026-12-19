export class ServiceError extends Error {
  constructor(
    public service: string,
    message: string,
    public status?: number,
  ) {
    super(`${service}: ${message}`);
  }
}

export async function httpRequest(
  service: string,
  url: string,
  init: RequestInit & { timeoutMs: number; hostHeader?: string },
): Promise<Response> {
  const { timeoutMs, hostHeader, ...rest } = init;
  let res: Response;
  try {
    res = hostHeader
      ? await requestWithHost(url, hostHeader, rest, timeoutMs)
      : await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new ServiceError(service, `request to ${new URL(url).host} failed: ${msg}`);
  }
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 300);
    throw new ServiceError(service, `HTTP ${res.status} ${res.statusText} ${body}`.trim(), res.status);
  }
  return res;
}

/**
 * fetch() won't let callers set Host, but services behind a reverse proxy
 * (e.g. Traefik with a Host() or HostRegexp() rule) are often reached by IP
 * plus a Host header. Fall back to node:http(s) for those.
 */
async function requestWithHost(url: string, host: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const u = new URL(url);
  const mod = u.protocol === "https:" ? await import("node:https") : await import("node:http");
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined), Host: host };
  return new Promise((resolve, reject) => {
    const req = mod.request(
      u,
      { method: init.method ?? "GET", headers, timeout: timeoutMs, ...(u.protocol === "https:" ? { servername: host.split(":")[0] } : {}) },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 0, statusText: res.statusMessage ?? "" })),
        );
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error(`timed out after ${timeoutMs}ms`)));
    req.on("error", reject);
    if (typeof init.body === "string") req.write(init.body);
    req.end();
  });
}

export const errMsg =(e: unknown) => (e instanceof Error ? e.message : String(e));
