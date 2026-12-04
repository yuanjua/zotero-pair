/**
 * HTTP transport to Zotero's built-in local server (default http://127.0.0.1:23119).
 *
 * - `get` / `post` talk to the Zotero Pair addon's `/zotero-pair/*` endpoints (no extra setup).
 * - `execute` talks to the optional Debug Bridge addon (`/debug-bridge/execute`, dev only).
 */

export interface BridgeConfig {
  baseUrl?: string;
  /** Debug Bridge token — only needed for exec() and dev workflows. Users don't need this. */
  token?: string;
  timeout?: number;
}

export interface BridgeResponse<T = unknown> {
  ok: boolean;
  status: number;
  data: T;
  error?: string;
  durationMs: number;
}

const DEFAULT_BASE = "http://127.0.0.1:23119";
const DEFAULT_TIMEOUT = 30_000;

export class ZoteroBridge {
  readonly baseUrl: string;
  private token: string;
  private timeout: number;

  constructor(config: BridgeConfig = {}) {
    this.baseUrl = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, "");
    this.token = config.token ?? "";
    this.timeout = config.timeout ?? DEFAULT_TIMEOUT;
  }

  async execute<T = unknown>(script: string): Promise<BridgeResponse<T>> {
    const url = `${this.baseUrl}/debug-bridge/execute`;
    const start = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeout);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain", Authorization: `Bearer ${this.token}` },
        body: script,
        signal: controller.signal,
      });
      const durationMs = Date.now() - start;
      const text = await res.text();
      if (!res.ok) return { ok: false, status: res.status, data: undefined as T, error: text, durationMs };
      let data: T;
      try { data = JSON.parse(text) as T; } catch { data = text as T; }
      return { ok: true, status: res.status, data, durationMs };
    } catch (err) {
      return { ok: false, status: 0, data: undefined as T, error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - start };
    } finally {
      clearTimeout(timer);
    }
  }

  async get<T = unknown>(path: string, params: Record<string, string> = {}): Promise<BridgeResponse<T>> {
    const url = new URL(path, this.baseUrl);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const start = Date.now();
    try {
      const res = await fetch(url.toString());
      const text = await res.text();
      if (!res.ok) return { ok: false, status: res.status, data: undefined as T, error: text, durationMs: Date.now() - start };
      let data: T;
      try { data = JSON.parse(text) as T; } catch { data = text as T; }
      return { ok: true, status: res.status, data, durationMs: Date.now() - start };
    } catch (err) {
      return { ok: false, status: 0, data: undefined as T, error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - start };
    }
  }

  async post<T = unknown>(path: string, body: Record<string, unknown>): Promise<BridgeResponse<T>> {
    const url = new URL(path, this.baseUrl);
    const start = Date.now();
    try {
      const res = await fetch(url.toString(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const text = await res.text();
      if (!res.ok) return { ok: false, status: res.status, data: undefined as T, error: text, durationMs: Date.now() - start };
      let data: T;
      try { data = JSON.parse(text) as T; } catch { data = text as T; }
      return { ok: true, status: res.status, data, durationMs: Date.now() - start };
    } catch (err) {
      return { ok: false, status: 0, data: undefined as T, error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - start };
    }
  }
}
