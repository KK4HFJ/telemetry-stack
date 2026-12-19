import type { NodeRedConfig } from "../config.js";
import { httpRequest } from "../http.js";

export interface NrNode {
  id: string;
  type: string;
  z?: string;
  name?: string;
  label?: string;
  disabled?: boolean;
  d?: boolean;
  wires?: string[][];
  links?: string[];
  [key: string]: unknown;
}

export class NodeRedClient {
  private token?: string;

  constructor(private cfg: NodeRedConfig, private timeoutMs: number) {
    this.token = cfg.token;
  }

  /** Log in with username/password if no token was given (adminAuth "credentials"). */
  private async auth(): Promise<Record<string, string>> {
    if (!this.token && this.cfg.username && this.cfg.password) {
      const res = await httpRequest("node-red", `${this.cfg.url}/auth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: "node-red-admin",
          grant_type: "password",
          scope: "read",
          username: this.cfg.username,
          password: this.cfg.password,
        }),
        timeoutMs: this.timeoutMs,
        hostHeader: this.cfg.hostHeader,
      });
      this.token = ((await res.json()) as { access_token: string }).access_token;
    }
    return this.token ? { Authorization: `Bearer ${this.token}` } : {};
  }

  /** All flows, subflows and config nodes, via Admin API v2. */
  async flows(): Promise<{ rev: string; nodes: NrNode[] }> {
    const res = await httpRequest("node-red", `${this.cfg.url}/flows`, {
      headers: { ...(await this.auth()), "Node-RED-API-Version": "v2" },
      timeoutMs: this.timeoutMs,
      hostHeader: this.cfg.hostHeader,
    });
    const body = (await res.json()) as { rev: string; flows: NrNode[] };
    return { rev: body.rev, nodes: body.flows };
  }
}
