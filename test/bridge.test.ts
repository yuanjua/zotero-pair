import { describe, it, expect, vi, beforeEach } from "vitest";
import { ZoteroBridge } from "../src/sdk/bridge.js";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

describe("ZoteroBridge", () => {
  let bridge: ZoteroBridge;

  beforeEach(() => {
    bridge = new ZoteroBridge({ token: "test-token" });
    mockFetch.mockReset();
  });

  it("execute sends correct headers", async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 201, text: () => Promise.resolve('"7.0"') });
    const res = await bridge.execute("return Zotero.version");
    const [url, opts] = mockFetch.mock.calls[0];
    expect(url).toContain("/debug-bridge/execute");
    expect(opts.headers.Authorization).toBe("Bearer test-token");
    expect(res.ok).toBe(true);
    expect(res.data).toBe("7.0");
  });

  it("handles 401", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 401, text: () => Promise.resolve("invalid bearer token") });
    const res = await bridge.execute("return 1");
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
  });

  it("handles network error", async () => {
    mockFetch.mockRejectedValue(new Error("ECONNREFUSED"));
    const res = await bridge.execute("return 1");
    expect(res.ok).toBe(false);
    expect(res.error).toBe("ECONNREFUSED");
  });

  it("get sends to correct path", async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve('{"active":true}') });
    const res = await bridge.get("/zotero-pair/reader");
    expect(res.ok).toBe(true);
    expect((res.data as Record<string, unknown>).active).toBe(true);
  });

  it("post sends body", async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve('{"ok":true}') });
    const res = await bridge.post("/zotero-pair/search", { query: "test" });
    const [, opts] = mockFetch.mock.calls[0];
    expect(JSON.parse(opts.body)).toEqual({ query: "test" });
    expect(res.ok).toBe(true);
  });
});
