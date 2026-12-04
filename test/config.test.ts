import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadConfig,
  addTab,
  removeTab,
  resolveTab,
  inferTabFromNote,
  normalizeTabId,
} from "../src/config.js";
import { getStatsByTab } from "../src/rag/ingest.js";
import { createRegistry } from "../src/cli/index.js";

describe("Config-driven custom note tabs (~/.zpdb/config.json)", () => {
  let tmpDir: string;
  let cfgPath: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "zp-config-test-"));
    cfgPath = join(tmpDir, "config.json");
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("loads default catalogue + semantic_index tabs when config does not exist", () => {
    const cfg = loadConfig(cfgPath);
    expect(cfg.tabs.map((t) => t.id)).toEqual(["catalogue", "semantic_index"]);
    expect(cfg.tabs[0].tag).toBe("ZP-Catalogue");
    expect(cfg.tabs[1].tag).toBe("ZP-SemanticIndex");
  });

  it("adds, persists, and removes custom tabs while protecting defaults", () => {
    const { tab } = addTab(
      {
        id: "experiments",
        label: "Experiments",
        description: "Ablation tables and metrics",
        ragEnabled: false,
      },
      cfgPath,
    );
    expect(tab.id).toBe("experiments");
    expect(tab.tag).toBe("ZP-Tab:experiments");
    expect(tab.titleTemplate).toBe("[ZP-Index] Experiments");
    expect(tab.rag?.enabled).toBe(false);

    const loaded = loadConfig(cfgPath);
    expect(loaded.tabs.map((t) => t.id)).toEqual(["catalogue", "semantic_index", "experiments"]);

    expect(() => removeTab("catalogue", cfgPath)).toThrow(/built-in/i);
    const rem = removeTab("experiments", cfgPath);
    expect(rem.removed).toBe(true);
    expect(loadConfig(cfgPath).tabs.map((t) => t.id)).toEqual(["catalogue", "semantic_index"]);
  });

  it("preserves unrelated keys (embedding model) when tabs are added or removed", () => {
    writeFileSync(cfgPath, JSON.stringify({ model: "Xenova/multilingual-e5-small" }));
    addTab({ id: "experiments" }, cfgPath);
    expect(JSON.parse(readFileSync(cfgPath, "utf-8")).model).toBe("Xenova/multilingual-e5-small");
    removeTab("experiments", cfgPath);
    const after = JSON.parse(readFileSync(cfgPath, "utf-8"));
    expect(after.model).toBe("Xenova/multilingual-e5-small");
    expect(after.tabs.map((t: { id: string }) => t.id)).toEqual(["catalogue", "semantic_index"]);
  });

  it("resolves configured and ad-hoc tabs and infers tab id from note tags/title", () => {
    addTab({ id: "critique", label: "Critique", ragEnabled: true }, cfgPath);
    const cfg = loadConfig(cfgPath);

    expect(resolveTab("critique", cfg).tag).toBe("ZP-Tab:critique");
    expect(resolveTab("code-impl", cfg).tag).toBe("ZP-Tab:code-impl");
    expect(normalizeTabId("ZP-Tab:Bio Protocol")).toBe("bio_protocol");

    expect(inferTabFromNote("[ZP-Index] Critique", ["ZP-Tab:critique"], cfg)).toBe("critique");
    expect(inferTabFromNote("[ZP-Index] Catalogue", ["ZP-Catalogue"], cfg)).toBe("catalogue");
    expect(inferTabFromNote("[ZP-Index] Semantic Index", ["ZP-SemanticIndex"], cfg)).toBe("semantic_index");
    expect(inferTabFromNote("[ZP-Index] Custom", ["ZP-Tab:benchmarks"], cfg)).toBe("benchmarks");
  });

  it("registers zp tab list/add/remove in CommandRegistry", () => {
    const reg = createRegistry();
    expect(reg.resolve("tab", ["list"]).def?.name).toBe("list");
    expect(reg.resolve("tab", ["add", "experiments"]).def?.name).toBe("add");
    expect(reg.resolve("tab", ["remove", "experiments"]).def?.name).toBe("remove");
  });

  it("computes per-tab RAG stats breakdown via getStatsByTab", () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_key TEXT, note_key TEXT, char_count INTEGER, source_type TEXT
      );
      INSERT INTO chunks (item_key, note_key, char_count, source_type) VALUES
        ('P1', 'N1', 500, 'semantic_index'),
        ('P1', 'N1', 400, 'semantic_index'),
        ('P1', 'N2', 600, 'experiments'),
        ('P2', 'N3', 300, 'critique');
    `);
    const rows = getStatsByTab(db);
    db.close();
    expect(rows).toEqual([
      { tab: "semantic_index", papers: 1, notes: 1, chunks: 2, totalChars: 900 },
      { tab: "experiments", papers: 1, notes: 1, chunks: 1, totalChars: 600 },
      { tab: "critique", papers: 1, notes: 1, chunks: 1, totalChars: 300 },
    ]);
  });
});
