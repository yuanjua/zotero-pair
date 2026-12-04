import { describe, it, expect, vi, beforeEach } from "vitest";
import { createClient } from "../src/sdk/index.js";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

describe("ZoteroPairClient (typed)", () => {
  beforeEach(() => mockFetch.mockReset());

  function mockGet(data: unknown) {
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(data)) });
  }
  function mockPost(data: unknown) {
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(data)) });
  }

  it("focus() returns typed ReaderState", async () => {
    const zp = createClient({ token: "t" });
    mockGet({ active: true, page: 3, title: "Test", itemKey: "K" });
    const r = await zp.focus();
    expect(r.active).toBe(true);
    expect(r.page).toBe(3);
    expect(r.title).toBe("Test");
    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain("/zotero-pair/reader");
  });

  it("overview() passes key param", async () => {
    const zp = createClient({ token: "t" });
    mockGet({ meta: { key: "X", title: "Paper" }, totalPages: 10, outline: [], annotations: [], existingNotes: [] });
    const r = await zp.overview("X");
    expect(r.meta.key).toBe("X");
    expect(r.totalPages).toBe(10);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain("key=X");
  });

  it("readPages() returns typed result", async () => {
    const zp = createClient({ token: "t" });
    mockGet({ itemKey: "K", from: 1, to: 3, totalPages: 10, hasMore: true, pages: [{ page: 1, text: "hello" }] });
    const r = await zp.readPages(1, 3);
    expect(r.hasMore).toBe(true);
    expect(r.pages[0].text).toBe("hello");
  });

  it("search() posts body with typed result", async () => {
    const zp = createClient({ token: "t" });
    mockPost({ active: true, query: "test", matchCount: 5, matches: [] });
    const r = await zp.search("test", { maxResults: 10 });
    expect(r.query).toBe("test");
    expect(r.matchCount).toBe(5);
  });

  it("writeNotes() posts notes with defaults", async () => {
    const zp = createClient({ token: "t" });
    mockPost({ ok: true, parentKey: "K", prefix: "[ZP-Index]", tag: "Agent-Summary", created: [{ key: "N", title: "T", version: 1 }] });
    const r = await zp.writeNotes("K", [{ html: "<h1>Test</h1>" }]);
    expect(r.ok).toBe(true);
    expect(r.created[0].key).toBe("N");
    const [, opts] = mockFetch.mock.calls[0];
    const body = JSON.parse(opts.body);
    expect(body.parentKey).toBe("K");
    expect(body.prefix).toBe("[ZP-Index]");
  });

  it("jumpTo() posts page number", async () => {
    const zp = createClient({ token: "t" });
    mockPost({ ok: true, page: 5 });
    const r = await zp.jumpTo(5);
    expect(r.ok).toBe(true);
    expect(r.page).toBe(5);
  });

  it("toast() posts message", async () => {
    const zp = createClient({ token: "t" });
    mockPost({ ok: true, message: "Hello" });
    const r = await zp.toast("Hello", "Test");
    expect(r.ok).toBe(true);
    const [, opts] = mockFetch.mock.calls[0];
    expect(JSON.parse(opts.body).headline).toBe("Test");
  });

  it("exec() runs debug-bridge", async () => {
    const zp = createClient({ token: "t" });
    mockFetch.mockResolvedValue({ ok: true, status: 201, text: () => Promise.resolve('"hello"') });
    const r = await zp.exec("return 'hello'");
    expect(r).toBe("hello");
  });

  it("highlight() sends annotation data", async () => {
    const zp = createClient({ token: "t" });
    mockPost({ ok: true, key: "A1", page: 3 });
    const r = await zp.highlight("test text", { page: 3, color: "#ff0000" });
    expect(r.ok).toBe(true);
    const [, opts] = mockFetch.mock.calls[0];
    const body = JSON.parse(opts.body);
    expect(body.text).toBe("test text");
    expect(body.color).toBe("#ff0000");
  });

  it("readNote() passes options", async () => {
    const zp = createClient({ token: "t" });
    mockGet({ itemKey: "K", title: "Paper", prefix: "[ZP-Index]", totalVersions: 2, notes: [] });
    const r = await zp.readNote({ key: "K", all: true });
    expect(r.prefix).toBe("[ZP-Index]");
    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain("key=K");
    expect(url).toContain("all=true");
  });
});
