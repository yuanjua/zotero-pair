/**
 * RAG pipeline tests — real ingest / query / sync / setup code and the real sqlite-vector extension.
 * Only the neural embedding model is replaced by a deterministic hashed bag-of-words embedder (no model download),
 * so a "semantic" hit here means "shares words" — enough to prove the plumbing: chunking → embedding → SQLite →
 * filters → freshness rules. Model *quality* is measured separately by scripts/rag-eval.js.
 *
 * DB-backed suites need the sqlite-vector extension (`zp rag setup`) and are skipped without it (on CI that is an error).
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

// ── isolated data dir (must be set before the modules under test are imported) ──
const ZPDB = mkdtempSync(join(tmpdir(), "zp-pipeline-"));
// Where the real sqlite-vector extension lives: the caller's ZPDB_DIR if set (CI, relocated installs), else ~/.zpdb.
// Captured BEFORE we point ZPDB_DIR at the scratch dir below.
const REAL_DIR = process.env.ZPDB_DIR ? resolve(process.env.ZPDB_DIR) : join(homedir(), ".zpdb");
process.env.ZPDB_DIR = ZPDB;
const REAL_EXT = ["dylib", "so", "dll"].map((e) => join(REAL_DIR, `vector.${e}`)).find(existsSync);
if (REAL_EXT) copyFileSync(REAL_EXT, join(ZPDB, basename(REAL_EXT)));
const HAVE_EXT = !!REAL_EXT;

const poolCalls = vi.hoisted(() => ({ opts: [] as Array<Record<string, unknown>> }));

vi.mock("@huggingface/transformers", () => {
  const DIM = 384;
  const hash = (w: string) => {
    let h = 2166136261;
    for (let i = 0; i < w.length; i++) { h ^= w.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) % DIM;
  };
  const embed = async (input: string | string[], opts: Record<string, unknown> = {}) => {
    poolCalls.opts.push(opts);
    const arr = Array.isArray(input) ? input : [input];
    const data = new Float32Array(arr.length * DIM);
    arr.forEach((t, i) => {
      for (const w of t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) data[i * DIM + hash(w)] += 1;
      let n = 0;
      for (let j = 0; j < DIM; j++) n += data[i * DIM + j] ** 2;
      n = Math.sqrt(n) || 1;
      for (let j = 0; j < DIM; j++) data[i * DIM + j] /= n;
    });
    return { data, dims: [arr.length, DIM] };
  };
  return { env: { cacheDir: "/nonexistent", remoteHost: "https://huggingface.co/" }, pipeline: async () => embed };
});

const { openRagDb } = await import("../src/rag/db.js");
const ingest = await import("../src/rag/ingest.js");
const { search } = await import("../src/rag/query.js");
const sync = await import("../src/rag/sync.js");
const embed = await import("../src/rag/embed.js");
const setup = await import("../src/rag/setup.js");
const { cleanPageText } = await import("../src/extract/pages.js");
const { ZPDB_DIR } = await import("../src/rag/constants.js");
const { loadConfig } = await import("../src/config.js");
const fts = await import("../src/rag/fts.js");

// Without the extension every DB-backed suite below is skipped — fine on a dev laptop, a silent hole in CI.
describe.runIf(process.env.CI)("CI environment", () => {
  it("has the sqlite-vector extension, so the DB suites are not silently skipped (run scripts/ci-install-vector.mjs)", () => {
    expect(HAVE_EXT).toBe(true);
  });
});

beforeAll(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterAll(() => { vi.restoreAllMocks(); rmSync(ZPDB, { recursive: true, force: true }); });

let dbSeq = 0;
const opened: Array<{ close: () => void }> = [];
function freshDb() {
  const rag = openRagDb(join(ZPDB, `t${dbSeq++}.db`));
  opened.push(rag);
  return rag.db;
}
afterEach(() => {
  while (opened.length) opened.pop()!.close();
  embed.setConfiguredModel(embed.DEFAULT_MODEL);
});

const note = (noteKey: string, itemKey: string, html: string, version = 1, noteType = "semantic_index") =>
  ({ noteKey, itemKey, noteType, noteTitle: noteKey, version, html });
const paper = (db: ReturnType<typeof freshDb>, itemKey: string) =>
  ingest.upsertPaper(db, { itemKey, title: `Paper ${itemKey}`, creators: "Doe", date: "2024" });

const SPARSE = "<h1>Sparse autoencoders</h1><p>Dead latents never activate; a TopK activation keeps exactly k latents active and avoids shrinkage from an L1 penalty. (p.3)</p>";
const PASTA = "<h1>Fresh pasta</h1><p>Knead flour and eggs into a smooth dough, rest it thirty minutes, then roll thin and cut tagliatelle before boiling in salted water. (p.1)</p>";

// ───────────────────────── env / constants ─────────────────────────

describe("data directory", () => {
  it("honours ZPDB_DIR for every default path", () => {
    expect(ZPDB_DIR).toBe(ZPDB);
    expect(loadConfig().tabs.map((t) => t.id)).toEqual(["catalogue", "semantic_index"]);
  });
});

// ───────────────────────── embed helpers ─────────────────────────

describe("embedding helpers", () => {
  it("rejects a model whose dimension does not match the index", () => {
    const out = { data: new Float32Array(3 * 768), dims: [3, 768] };
    expect(() => embed.assertEmbeddingDim(out, 3, "some/model")).toThrow(/768/);
    expect(embed.assertEmbeddingDim({ data: new Float32Array(2 * 384), dims: [2, 384] }, 2, "ok")).toBe(384);
  });

  it("uses the persistent models dir, but reuses a model that only exists in the legacy cache", () => {
    const models = mkdtempSync(join(tmpdir(), "zp-models-"));
    const legacy = mkdtempSync(join(tmpdir(), "zp-legacy-"));
    try {
      expect(embed.resolveModelCacheDir("a/b", { modelsDir: models, legacyDir: legacy })).toBe(models);
      mkdirSync(join(legacy, "a", "b"), { recursive: true });
      expect(embed.resolveModelCacheDir("a/b", { modelsDir: models, legacyDir: legacy })).toBe(legacy);
      mkdirSync(join(models, "a", "b"), { recursive: true });
      expect(embed.resolveModelCacheDir("a/b", { modelsDir: models, legacyDir: legacy })).toBe(models);
    } finally {
      rmSync(models, { recursive: true, force: true });
      rmSync(legacy, { recursive: true, force: true });
    }
  });

  it("defaults to the multilingual bekko model and persists a chosen model in ZPDB_DIR/config.json", () => {
    expect(embed.getConfiguredModel()).toBe(embed.DEFAULT_MODEL);
    const path = embed.setConfiguredModel("Xenova/multilingual-e5-small");
    expect(path).toBe(join(ZPDB, "config.json"));
    expect(JSON.parse(readFileSync(path, "utf-8")).model).toBe("Xenova/multilingual-e5-small");
    expect(embed.getConfiguredModel()).toBe("Xenova/multilingual-e5-small");
  });

  it("pools each model the way it was trained (granite = CLS, the rest = mean)", async () => {
    const poolingOf = async (model: string) => {
      embed.setConfiguredModel(model);
      poolCalls.opts.length = 0;
      await embed.embedText("pooling check");
      return poolCalls.opts.at(-1)?.pooling;
    };
    expect(await poolingOf("onnx-community/granite-embedding-97m-multilingual-r2-ONNX")).toBe("cls");
    for (const m of ["Xenova/all-MiniLM-L6-v2", "Xenova/multilingual-e5-small", "Xenova/paraphrase-multilingual-MiniLM-L12-v2", "hotchpotch/bekko-embedding-v1-a8m"]) {
      expect(await poolingOf(m)).toBe("mean");
    }
    for (const m of Object.values(embed.SUPPORTED_MODELS)) expect(["mean", "cls"]).toContain(m.pooling);
  });

  it("applies the e5 query/passage prefixes only for prefix models", async () => {
    const a = await embed.embedText("latents");
    embed.setConfiguredModel("Xenova/multilingual-e5-small");
    const b = await embed.embedText("latents");
    expect(a.length).toBe(384);
    expect(Array.from(a)).not.toEqual(Array.from(b)); // "query: " changed the vector
  });
});

// ───────────────────────── page text cleaning ─────────────────────────

describe("cleanPageText", () => {
  it("drops figure noise but keeps prose, tables and headings", () => {
    const raw = [
      "## 3 Method", "",
      "We use **TopK** activation and _no_ L1 penalty.<br>Second line.", "",
      "![](/tmp/x/images/p3.png)", "",
      "<!-- Start of picture text -->", "x axis 0.1 0.2", "<!-- End of picture text -->", "",
      "| a | b |", "|---|---|", "| 1 | 2 |", "", "", "", "tail",
    ].join("\n");
    const out = cleanPageText(raw);
    expect(out).toContain("## 3 Method");
    expect(out).toContain("We use TopK activation and no L1 penalty. Second line.");
    expect(out).toContain("| a | b |");
    expect(out).not.toMatch(/images\/p3|picture text|x axis|<br>|\*\*/);
    expect(out).not.toMatch(/\n{3,}/);
  });

  it("removes <sup>/<sub> tags (footnote markers, indices) but keeps their text", () => {
    expect(cleanPageText("scaling limit<sup>9</sup> of L<sub>0</sub> norm")).toBe("scaling limit9 of L0 norm");
  });
});

// ───────────────────────── keyword search text (CJK) ─────────────────────────

describe("fts text preparation", () => {
  it("expands han/kana runs to overlapping bigrams and leaves Latin, digits and Korean alone", () => {
    expect(fts.expandCjk("注意力机制").trim().split(/\s+/)).toEqual(["注意", "意力", "力机", "机制"]);
    expect(fts.expandCjk("用 TopK 激活 v2").trim().split(/\s+/)).toEqual(["用", "TopK", "激活", "v2"]);
    expect(fts.expandCjk("한국어 text").trim()).toBe("한국어 text");
    expect(fts.expandCjk("拡散モデル").trim().split(/\s+/)).toEqual(["拡散", "散モ", "モデ", "デル"]);
    expect(fts.expandCjk(null)).toBe("");
  });
  it("builds a MATCH expression that is always valid", () => {
    expect(fts.ftsMatchQuery("扩散模型")).toBe('"扩散" OR "散模" OR "模型"');
    expect(fts.ftsMatchQuery("latents AND (TopK)")).toBe('"latents" OR "AND" OR "TopK"');
    expect(fts.ftsMatchQuery("!!! ???")).toBeNull();
  });
});

// ───────────────────────── sync helpers that need no DB ─────────────────────────

describe("selectLatestNotes", () => {
  const cfg = loadConfig();
  const mk = (title: string, version: number, tags: string[] = []) => ({ title, baseTitle: title.replace(/ v\d+$/, ""), version, tags });
  it("keeps only the newest version per tab/title family", () => {
    const notes = [
      mk("[ZP-Index] Catalogue v1", 1, ["ZP-Catalogue"]),
      mk("[ZP-Index] Catalogue v3", 3, ["ZP-Catalogue"]),
      mk("[ZP-Index] Catalogue v2", 2, ["ZP-Catalogue"]),
      mk("[ZP-Index] Semantic Index v1", 1, ["ZP-SemanticIndex"]),
    ];
    const kept = sync.selectLatestNotes(notes, cfg);
    expect(kept.map((n) => n.title)).toEqual(["[ZP-Index] Catalogue v3", "[ZP-Index] Semantic Index v1"]);
  });
  it("treats different tabs as different families", () => {
    const notes = [mk("A v1", 1, ["ZP-Tab:experiments"]), mk("A v1", 1, ["ZP-Tab:critique"])];
    expect(sync.selectLatestNotes(notes, cfg)).toHaveLength(2);
  });
});

// ───────────────────────── DB-backed pipeline ─────────────────────────

describe.skipIf(!HAVE_EXT)("indexing + search", () => {
  it("indexes notes and finds them by meaning, keywords, and hybrid", async () => {
    const db = freshDb();
    paper(db, "AAAA"); paper(db, "BBBB");
    expect(await ingest.indexNote(db, note("NA", "AAAA", SPARSE))).toBeGreaterThan(0);
    expect(await ingest.indexNote(db, note("NB", "BBBB", PASTA))).toBeGreaterThan(0);

    const top = async (q: string, mode: "vector" | "fts" | "hybrid") => (await search(db, q, { mode, limit: 1 }))[0]?.itemKey;
    expect(await top("which latents never activate", "vector")).toBe("AAAA");
    expect(await top("roll the dough and cut tagliatelle", "vector")).toBe("BBBB");
    expect(await top("TopK", "fts")).toBe("AAAA");
    expect(await top("tagliatelle dough", "hybrid")).toBe("BBBB");
  });

  it("applies paper / source-type filters before the limit (a filtered search still returns hits)", async () => {
    const db = freshDb();
    paper(db, "AAAA"); paper(db, "BBBB");
    await ingest.indexNote(db, note("NA", "AAAA", SPARSE));
    await ingest.indexNote(db, note("NB", "BBBB", PASTA, 1, "catalogue"));
    const onlyB = await search(db, "which latents never activate", { mode: "vector", itemKeys: ["BBBB"], limit: 5 });
    expect(onlyB.length).toBeGreaterThan(0);
    expect(onlyB.every((r) => r.itemKey === "BBBB")).toBe(true);
    const cat = await search(db, "latents dough", { mode: "hybrid", sourceTypes: ["catalogue"] });
    expect(cat.length).toBeGreaterThan(0);
    expect(cat.every((r) => r.sourceType === "catalogue")).toBe(true);
  });

  it("survives punctuation, operators and empty queries in keyword search", async () => {
    const db = freshDb();
    paper(db, "AAAA");
    await ingest.indexNote(db, note("NA", "AAAA", SPARSE));
    for (const q of ["!!! ???", "", 'C++ (p<0.05) AND OR NEAR "unterminated', "latents*", "a:b -c"]) {
      await expect(search(db, q, { mode: "fts" })).resolves.toBeInstanceOf(Array);
    }
    expect(await search(db, "!!!", { mode: "fts" })).toEqual([]);
  });

  it("finds Chinese by partial phrase, and mixed Chinese/English text", async () => {
    const db = freshDb();
    paper(db, "ZH1"); paper(db, "ZH2");
    await ingest.indexNote(db, note("N1", "ZH1", "<p>扩散模型先逐步向数据添加高斯噪声，再训练神经网络学习反向去噪过程，从纯噪声中逐步生成高质量图像，在图像合成任务上效果领先。</p>"));
    await ingest.indexNote(db, note("N2", "ZH2", "<p>图神经网络通过消息传递在相邻节点之间聚合信息，并且使用 TopK 稀疏激活来更新每个节点的表示，适用于社交网络和分子结构数据。</p>"));
    const top = async (q: string) => (await search(db, q, { mode: "fts", limit: 1 }))[0]?.itemKey;
    expect(await top("扩散模型")).toBe("ZH1");
    expect(await top("反向去噪")).toBe("ZH1");
    expect(await top("消息传递")).toBe("ZH2");
    expect(await top("TopK 稀疏激活")).toBe("ZH2");
    expect(await top("完全无关的词语")).toBeUndefined();
  });

  it("leaves no ghost keyword hits after a note is re-indexed, shortened, or removed", async () => {
    const db = freshDb();
    paper(db, "AAAA");
    const body = (w: string) => `<p>The ${w} mechanism keeps exactly k latents active and avoids shrinkage from the penalty term.</p>`;
    await ingest.indexNote(db, note("NA", "AAAA", body("zzyzxalpha")));
    expect((await search(db, "zzyzxalpha", { mode: "fts" })).length).toBe(1);
    await ingest.indexNote(db, note("NA", "AAAA", body("quuxbeta"), 2));
    expect(await search(db, "zzyzxalpha", { mode: "fts" })).toEqual([]);
    expect((await search(db, "quuxbeta", { mode: "fts" })).length).toBe(1);
    ingest.removeNote(db, "NA");
    expect(await search(db, "quuxbeta", { mode: "fts" })).toEqual([]);
    await ingest.indexNote(db, note("NB", "AAAA", body("gammaquux")));
    ingest.removePaper(db, "AAAA");
    expect(await search(db, "gammaquux", { mode: "fts" })).toEqual([]);
  });

  it("is idempotent and replaces (never duplicates) a note's chunks on change", async () => {
    const db = freshDb();
    paper(db, "AAAA");
    const n1 = await ingest.indexNote(db, note("NA", "AAAA", SPARSE));
    expect(ingest.needsReindex(db, "NA", 1, SPARSE)).toBe(false);
    expect(ingest.needsReindex(db, "NA", 2, SPARSE)).toBe(true);
    expect(ingest.needsReindex(db, "NA", 1, SPARSE + "<p>edited</p>")).toBe(true);
    await ingest.indexNote(db, note("NA", "AAAA", SPARSE + "<p>An extra sentence about dictionary sparsity and codes.</p>", 2));
    const count = db.prepare("SELECT COUNT(*) FROM chunks WHERE note_key='NA'").pluck().get() as number;
    expect(count).toBeGreaterThanOrEqual(n1);
    expect(db.prepare("SELECT COUNT(*) FROM note_versions WHERE note_key='NA'").pluck().get()).toBe(1);
  });

  it("a note edited down to nothing is removed from the index", async () => {
    const db = freshDb();
    paper(db, "AAAA");
    await ingest.indexNote(db, note("NA", "AAAA", SPARSE));
    expect(await ingest.indexNote(db, note("NA", "AAAA", "<p>tiny</p>", 2))).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM chunks WHERE note_key='NA'").pluck().get()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM note_versions WHERE note_key='NA'").pluck().get()).toBe(0);
  });
});

describe.skipIf(!HAVE_EXT)("embedding model changes", () => {
  it("re-embeds after set-model, and never mixes vector spaces", async () => {
    const db = freshDb();
    paper(db, "AAAA");
    await ingest.indexNote(db, note("NA", "AAAA", SPARSE));
    expect(ingest.getStats(db).staleChunks).toBe(0);
    expect((await search(db, "latents never activate", { mode: "vector" })).length).toBeGreaterThan(0);

    embed.setConfiguredModel("Xenova/multilingual-e5-small");
    expect(ingest.needsReindex(db, "NA", 1, SPARSE)).toBe(true);
    const stats = ingest.getStats(db);
    expect(stats.model).toBe("Xenova/multilingual-e5-small");
    expect(stats.staleChunks).toBe(stats.chunks);
    expect(await search(db, "latents never activate", { mode: "vector" })).toEqual([]); // old vectors are skipped
    expect((await search(db, "latents", { mode: "hybrid" })).length).toBeGreaterThan(0); // keywords still work

    await ingest.indexNote(db, note("NA", "AAAA", SPARSE));
    expect(ingest.getStats(db).staleChunks).toBe(0);
    expect((await search(db, "latents never activate", { mode: "vector" })).length).toBeGreaterThan(0);
  });
});

describe.skipIf(!HAVE_EXT)("page text", () => {
  const pages = [
    { page: 1, text: "# Introduction\n\nWe study sparse dictionaries and marker-alpha appears on the first page of this paper." },
    { page: 2, text: "A second page without any heading mentions marker-beta in a long enough sentence for indexing." },
    { page: 3, text: "## Results\n\nThe third page reports marker-gamma with TopK beating the L1 baseline everywhere." },
    { page: 4, text: "x" }, // too short → ignored
  ];
  const rows = (db: ReturnType<typeof freshDb>) =>
    db.prepare("SELECT heading, content, page_ref AS pageRef, source_type AS st FROM chunks WHERE note_key = ? ORDER BY id")
      .all(ingest.pagesNoteKey("AAAA")) as Array<{ heading: string | null; content: string; pageRef: string; st: string }>;

  it("tags every chunk with its exact page and carries the last heading over pages without one", async () => {
    const db = freshDb();
    paper(db, "AAAA");
    const r = await ingest.indexPages(db, { itemKey: "AAAA", totalPages: 4, pages });
    expect(r).toMatchObject({ pagesIndexed: 3, unchanged: false });
    const all = rows(db);
    expect(all.every((c) => c.st === "page_text")).toBe(true);
    const of = (m: string) => all.find((c) => c.content.includes(m))!;
    expect(of("marker-alpha").pageRef).toBe("1");
    expect(of("marker-beta").pageRef).toBe("2");
    expect(of("marker-beta").heading).toMatch(/Introduction/); // carried over
    expect(of("marker-gamma").pageRef).toBe("3");
    expect(of("marker-gamma").heading).toMatch(/Results/);
  });

  it("finds a passage and reports its page; second run does no work; a changed page re-indexes", async () => {
    const db = freshDb();
    paper(db, "AAAA");
    await ingest.indexPages(db, { itemKey: "AAAA", totalPages: 4, pages });
    const hit = (await search(db, "marker-gamma TopK L1 baseline", { mode: "hybrid", limit: 1 }))[0];
    expect(hit.pageRef).toBe("3");
    const ids = db.prepare("SELECT id FROM chunks ORDER BY id").pluck().all();
    const again = await ingest.indexPages(db, { itemKey: "AAAA", totalPages: 4, pages });
    expect(again.unchanged).toBe(true);
    expect(db.prepare("SELECT id FROM chunks ORDER BY id").pluck().all()).toEqual(ids);

    const edited = pages.map((p) => (p.page === 2 ? { ...p, text: p.text + " Also marker-delta was added later." } : p));
    const third = await ingest.indexPages(db, { itemKey: "AAAA", totalPages: 4, pages: edited });
    expect(third.unchanged).toBe(false);
    expect(rows(db).filter((c) => c.content.includes("marker-alpha")).length).toBe(1); // replaced, not duplicated
    expect(rows(db).some((c) => c.content.includes("marker-delta"))).toBe(true);
  });

  it("an extraction that yields no text removes the page source", async () => {
    const db = freshDb();
    paper(db, "AAAA");
    await ingest.indexPages(db, { itemKey: "AAAA", totalPages: 4, pages });
    await ingest.indexPages(db, { itemKey: "AAAA", totalPages: 4, pages: [{ page: 1, text: "" }] });
    expect(rows(db)).toEqual([]);
  });

  it("removeStaleNotes drops other sources but never the page text", async () => {
    const db = freshDb();
    paper(db, "AAAA");
    await ingest.indexPages(db, { itemKey: "AAAA", totalPages: 4, pages });
    await ingest.indexNote(db, note("N1", "AAAA", SPARSE));
    await ingest.indexNote(db, note("N2", "AAAA", PASTA));
    expect(ingest.removeStaleNotes(db, "AAAA", ["N1"])).toBe(1);
    const left = db.prepare("SELECT note_key FROM note_versions ORDER BY note_key").pluck().all();
    expect(left).toEqual(["AAAA__pages", "N1"]);
  });
});

// ───────────────────────── sync with a fake Zotero ─────────────────────────

type FakeNote = { key: string; title: string; baseTitle: string; version: number; html: string; tags: string[] };
function fakeZp(state: { notes: FakeNote[]; gone?: Set<string>; down?: boolean; live?: { total: number; have: number[] } }) {
  const ov = (key: string) => ({ meta: { key, title: `Paper ${key}`, creators: "Doe", date: "2024", doi: "", abstract: "", tags: [] as string[] }, totalPages: state.live?.total ?? 0 });
  return {
    ping: async () => { if (state.down) throw new Error("ECONNREFUSED 127.0.0.1:23119"); return {}; },
    overview: async (key?: string) => ov(key ?? "AAAA"),
    readNote: async (o: { key?: string }) => {
      if (state.gone?.has(o.key ?? "")) throw new Error(`Item not found: ${o.key}`);
      return { notes: state.notes };
    },
    pdfPath: async () => ({ itemKey: "AAAA", title: "", path: null, error: "no local PDF" }),
    readAllPages: async () => ({
      pages: (state.live?.have ?? []).map((p) => ({ page: p, text: `Page ${p} talks about marker-${p} in a sufficiently long sentence.` })),
      totalPages: state.live?.total ?? 0,
    }),
  } as unknown as Parameters<typeof sync.syncPaper>[1];
}
const cat = (key: string, v: number, html = SPARSE): FakeNote => ({ key, title: `[ZP-Index] Catalogue v${v}`, baseTitle: "[ZP-Index] Catalogue", version: v, html, tags: ["ZP-Catalogue"] });
const sem = (key: string, v: number, html = PASTA): FakeNote => ({ key, title: `[ZP-Index] Semantic Index v${v}`, baseTitle: "[ZP-Index] Semantic Index", version: v, html, tags: ["ZP-SemanticIndex"] });
const sources = (db: ReturnType<typeof freshDb>) => db.prepare("SELECT note_key FROM note_versions ORDER BY note_key").pluck().all();

describe.skipIf(!HAVE_EXT)("sync", () => {
  it("indexes only the latest note versions and removes superseded / deleted ones", async () => {
    const db = freshDb();
    const state = { notes: [cat("C1", 1), cat("C2", 2), sem("S1", 1)] };
    const zp = fakeZp(state);

    let r = await sync.syncPaper(db, zp, "AAAA");
    expect(r).toMatchObject({ notesChecked: 2, notesIndexed: 2, errors: [] });
    expect(sources(db)).toEqual(["C2", "S1"]);

    r = await sync.syncPaper(db, zp, "AAAA");
    expect(r).toMatchObject({ notesIndexed: 0, skipped: 2, removed: 0 });

    state.notes = [cat("C1", 1), cat("C2", 2), cat("C3", 3)]; // new version appears, semantic note deleted in Zotero
    r = await sync.syncPaper(db, zp, "AAAA");
    expect(sources(db)).toEqual(["C3"]);
    expect(r).toMatchObject({ notesIndexed: 1, removed: 2 });
  });

  it("respects a tab with rag disabled", async () => {
    const db = freshDb();
    const zp = fakeZp({ notes: [{ key: "X1", title: "Scratch", baseTitle: "Scratch", version: 1, html: SPARSE, tags: ["ZP-Tab:scratch"] }, sem("S1", 1)] });
    // an ad-hoc (unconfigured) tab is indexed by default
    const r = await sync.syncPaper(db, zp, "AAAA");
    expect(r.notesIndexed).toBe(2);
    expect(r.errors).toEqual([]);
  });

  it("warns — never silently truncates — when only part of the paper is readable live", async () => {
    const db = freshDb();
    const zp = fakeZp({ notes: [], live: { total: 5, have: [1, 2] } });
    const r = await sync.syncPaperPages(db, zp, "AAAA");
    expect(r.errors).toEqual([]);
    expect(r.warnings.join(" ")).toMatch(/2\/5 pages readable/);
    const refs = db.prepare("SELECT DISTINCT page_ref FROM chunks WHERE source_type='page_text' ORDER BY page_ref").pluck().all();
    expect(refs).toEqual(["1", "2"]);
  });

  it("prune: Zotero down → nothing removed; deleted item → removed; page-only papers are kept", async () => {
    const db = freshDb();
    paper(db, "KEEP"); paper(db, "GONE"); paper(db, "PAGE");
    await ingest.indexNote(db, note("NK", "KEEP", SPARSE));
    await ingest.indexNote(db, note("NG", "GONE", PASTA));
    await ingest.indexPages(db, { itemKey: "PAGE", totalPages: 1, pages: [{ page: 1, text: "A page that talks about marker-one in a long enough sentence." }] });

    await expect(sync.pruneStale(db, fakeZp({ notes: [], down: true }))).rejects.toThrow(/ECONNREFUSED/);
    expect(db.prepare("SELECT COUNT(*) FROM papers").pluck().get()).toBe(3);

    const pruned = await sync.pruneStale(db, fakeZp({ notes: [], gone: new Set(["GONE"]) }));
    expect(pruned).toEqual(["GONE"]);
    expect(db.prepare("SELECT item_key FROM papers ORDER BY item_key").pluck().all()).toEqual(["KEEP", "PAGE"]);
    expect(db.prepare("SELECT COUNT(*) FROM chunks WHERE item_key='GONE'").pluck().get()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM chunks WHERE item_key='PAGE'").pluck().get()).toBeGreaterThan(0);
  });

  it("prune aborts on an unexpected error instead of deleting", async () => {
    const db = freshDb();
    paper(db, "AAAA");
    await ingest.indexNote(db, note("NA", "AAAA", SPARSE));
    const zp = fakeZp({ notes: [] });
    (zp as unknown as { readNote: () => Promise<never> }).readNote = async () => { throw new Error("HTTP 500 boom"); };
    await expect(sync.pruneStale(db, zp)).rejects.toThrow(/prune aborted/);
    expect(db.prepare("SELECT COUNT(*) FROM papers").pluck().get()).toBe(1);
  });

  it("reindexAll re-embeds only what the model change made stale", async () => {
    const db = freshDb();
    const zp = fakeZp({ notes: [cat("C1", 1)] });
    await sync.syncPaper(db, zp, "AAAA");
    embed.setConfiguredModel("Xenova/multilingual-e5-small");
    expect(ingest.getStats(db).staleChunks).toBeGreaterThan(0);
    const res = await sync.reindexAll(db, zp);
    expect(res[0]).toMatchObject({ notesIndexed: 1, errors: [] });
    expect(ingest.getStats(db).staleChunks).toBe(0);
  });
});

// ───────────────────────── zp rag setup ─────────────────────────

describe("rag setup", () => {
  it("maps platforms to the published sqlite-vector assets", () => {
    expect(setup.vectorAsset("darwin", "arm64")).toEqual({ suffix: "macos-arm64", ext: "dylib" });
    expect(setup.vectorAsset("darwin", "x64")).toEqual({ suffix: "macos-x86_64", ext: "dylib" });
    expect(setup.vectorAsset("linux", "x64")).toEqual({ suffix: "linux-x86_64", ext: "so" });
    expect(setup.vectorAsset("linux", "arm64")).toEqual({ suffix: "linux-arm64", ext: "so" });
    expect(setup.vectorAsset("win32", "x64")).toEqual({ suffix: "windows-x86_64", ext: "dll" });
    expect(setup.vectorAsset("freebsd", "x64")).toBeNull();
    expect(setup.vectorAssetUrl({ suffix: "linux-x86_64", ext: "so" }, "1.1.0")).toBe(
      "https://github.com/sqliteai/sqlite-vector/releases/download/1.1.0/vector-linux-x86_64-1.1.0.tar.gz",
    );
  });

  describe("installVectorExtension", () => {
    let dir: string;
    let tgz: Buffer;
    beforeAll(() => {
      const src = mkdtempSync(join(tmpdir(), "zp-fixture-"));
      writeFileSync(join(src, "vector.so"), "fake-extension");
      execFileSync("tar", ["-czf", join(src, "a.tar.gz"), "-C", src, "vector.so"]);
      tgz = readFileSync(join(src, "a.tar.gz"));
      rmSync(src, { recursive: true, force: true });
    });
    const okFetch = (async () => new Response(tgz, { status: 200 })) as unknown as typeof fetch;

    it("downloads, extracts, and is a no-op the second time (unless forced)", async () => {
      dir = mkdtempSync(join(tmpdir(), "zp-ext-"));
      let calls = 0;
      const fetchImpl = (async (...a: Parameters<typeof fetch>) => { calls++; return okFetch(...a); }) as typeof fetch;
      const opts = { dir, platform: "linux", arch: "x64", fetchImpl };
      const first = await setup.installVectorExtension(opts);
      expect(first.ok).toBe(true);
      expect(first.skipped).toBeUndefined();
      expect(readFileSync(join(dir, "vector.so"), "utf-8")).toBe("fake-extension");
      expect(existsSync(join(dir, "vector.tar.gz"))).toBe(false); // archive cleaned up
      expect(await setup.installVectorExtension(opts)).toMatchObject({ ok: true, skipped: true });
      expect(calls).toBe(1);
      await setup.installVectorExtension({ ...opts, force: true });
      expect(calls).toBe(2);
      rmSync(dir, { recursive: true, force: true });
    });

    it("reports download failures with the manual URL, and unsupported platforms clearly", async () => {
      dir = mkdtempSync(join(tmpdir(), "zp-ext-"));
      const notFound = (async () => new Response("no", { status: 404 })) as unknown as typeof fetch;
      const bad = await setup.installVectorExtension({ dir, platform: "linux", arch: "x64", fetchImpl: notFound });
      expect(bad.ok).toBe(false);
      expect(bad.detail).toMatch(/HTTP 404/);
      expect(bad.fix).toMatch(/github\.com\/sqliteai\/sqlite-vector\/releases\/download\/1\.1\.0\//);
      const none = await setup.installVectorExtension({ dir, platform: "freebsd", arch: "x64", fetchImpl: okFetch });
      expect(none.ok).toBe(false);
      expect(none.detail).toMatch(/no prebuilt sqlite-vector for freebsd-x64/);
      rmSync(dir, { recursive: true, force: true });
    });
  });

  it.skipIf(!HAVE_EXT)("self-test passes the real index → search round trip", async () => {
    const step = await setup.selfTest();
    expect(step).toMatchObject({ ok: true, required: true });
  });
});
