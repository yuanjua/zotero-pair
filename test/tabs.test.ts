import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addTab, loadConfig, normalizeIcon, customTabsForAddon } from "../src/config.js";
import { syncTabsToAddon } from "../src/cli/tabs-sync.js";
import { sanitizeTabs, orderCustomTabs } from "../src/addon/ui.js";
import type { ZoteroPairClient } from "../src/sdk/index.js";

describe("tab icons: config", () => {
  let dir: string;
  let cfgPath: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "zp-tabs-test-"));
    cfgPath = join(dir, "config.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("accepts an emoji or up to 3 characters and treats none/number/default as 'use the number'", () => {
    expect(normalizeIcon("🧪")).toBe("🧪");
    expect(normalizeIcon(" EX ")).toBe("EX");
    expect(normalizeIcon("A1b")).toBe("A1b");
    for (const clear of ["none", "NONE", "number", "default", "", "  "]) expect(normalizeIcon(clear)).toBeUndefined();
    expect(() => normalizeIcon("toolong")).toThrow(/too long/);
  });

  it("counts emoji as one character, so a flag emoji or ZWJ-free emoji row is judged by code points", () => {
    expect(normalizeIcon("🔬")).toBe("🔬");
    expect(normalizeIcon("🔬🧪📊")).toBe("🔬🧪📊");
    expect(() => normalizeIcon("🔬🧪📊📈")).toThrow();
  });

  it("changing only the icon keeps label, description and the RAG setting", () => {
    addTab({ id: "experiments", label: "Experiments", description: "Ablations", ragEnabled: false }, cfgPath);
    const { tab, created } = addTab({ id: "experiments", icon: "🧪" }, cfgPath);
    expect(created).toBe(false);
    expect(tab).toMatchObject({ label: "Experiments", description: "Ablations", icon: "🧪", rag: { enabled: false } });
    expect(tab.titleTemplate).toBe("[ZP-Index] Experiments");
  });

  it("clears the icon with 'none', and persists it across a reload", () => {
    addTab({ id: "experiments", icon: "🧪" }, cfgPath);
    expect(loadConfig(cfgPath).tabs.find((t) => t.id === "experiments")?.icon).toBe("🧪");
    addTab({ id: "experiments", icon: "none" }, cfgPath);
    expect(loadConfig(cfgPath).tabs.find((t) => t.id === "experiments")?.icon).toBeUndefined();
  });

  it("a rejected icon leaves config.json untouched", () => {
    addTab({ id: "a" }, cfgPath);
    const before = readFileSync(cfgPath, "utf-8");
    expect(() => addTab({ id: "b", icon: "much too long" }, cfgPath)).toThrow();
    expect(readFileSync(cfgPath, "utf-8")).toBe(before);
  });

  it("ignores a hand-edited icon that is too long instead of failing the whole config", () => {
    writeFileSync(cfgPath, JSON.stringify({ tabs: [{ id: "x", label: "X", tag: "ZP-Tab:x", icon: "waytoolong" }] }));
    expect(loadConfig(cfgPath).tabs.find((t) => t.id === "x")?.icon).toBeUndefined();
  });

  it("customTabsForAddon lists only custom tabs, in config order, with icons when set", () => {
    addTab({ id: "b", label: "B", icon: "🧪" }, cfgPath);
    addTab({ id: "a", label: "A" }, cfgPath);
    expect(customTabsForAddon(loadConfig(cfgPath))).toEqual([
      { id: "b", label: "B", icon: "🧪" },
      { id: "a", label: "A" },
    ]);
  });
});

describe("tab icons: pushing the registry to the addon", () => {
  it("reports 'synced' and sends custom tabs only", async () => {
    const sent: unknown[] = [];
    const zp = { setTabs: async (t: unknown) => void sent.push(t) } as unknown as ZoteroPairClient;
    const status = await syncTabsToAddon(zp, { notePrefix: "[ZP-Index]", defaultTag: "x", tabs: [
      { id: "catalogue", label: "Catalogue", tag: "ZP-Catalogue", titleTemplate: "t" },
      { id: "e", label: "E", tag: "ZP-Tab:e", titleTemplate: "t", icon: "🧪" },
    ] } as never);
    expect(status).toBe("synced");
    expect(sent).toEqual([[{ id: "e", label: "E", icon: "🧪" }]]);
  });

  it("never throws when Zotero is closed or the addon is too old", async () => {
    const zp = { setTabs: async () => { throw new Error("ECONNREFUSED"); } } as unknown as ZoteroPairClient;
    expect(await syncTabsToAddon(zp, { notePrefix: "", defaultTag: "", tabs: [] } as never)).toBe("unavailable");
  });
});

describe("tab icons: addon registry and button order", () => {
  it("sanitizeTabs drops junk, built-ins and duplicates, and bounds labels and icons", () => {
    const out = sanitizeTabs([
      { id: "Experiments", label: "  Experiments ", icon: "🧪" },
      { id: "experiments", label: "dup" },
      { id: "catalogue", label: "no" },
      { id: "semantic_index" },
      { id: "bad id!", label: "no" },
      { id: "long", label: "L", icon: "toolong" },
      { id: "noLabel_two" },
      null, 7, { label: "no id" },
    ]);
    expect(out).toEqual([
      { id: "experiments", label: "Experiments", icon: "🧪" },
      { id: "long", label: "L" },
      { id: "nolabel_two", label: "Nolabel Two" },
    ]);
    expect(sanitizeTabs("nope")).toEqual([]);
  });

  const found = (...ids: string[]) => new Map(ids.map((id) => [id, `ZP-Tab:${id}`]));

  it("numbers tabs without an icon by configured position, and keeps the number when a paper lacks earlier tabs", () => {
    const registry = [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }];
    expect(orderCustomTabs(found("c", "a"), registry).map((t) => [t.id, t.glyph])).toEqual([["a", "1"], ["c", "3"]]);
  });

  it("shows the icon instead of the number, bare for emoji and boxed for short ASCII", () => {
    const registry = [{ id: "a", label: "A", icon: "🧪" }, { id: "b", label: "B", icon: "EX" }, { id: "c", label: "C" }];
    const tabs = orderCustomTabs(found("a", "b", "c"), registry);
    expect(tabs.map((t) => [t.glyph, t.bare])).toEqual([["🧪", true], ["EX", false], ["3", false]]);
  });

  it("puts tabs the CLI never announced after the configured ones, alphabetically, still numbered", () => {
    const tabs = orderCustomTabs(found("zeta", "a", "alpha"), [{ id: "a", label: "A" }]);
    expect(tabs.map((t) => [t.id, t.glyph, t.label])).toEqual([["a", "1", "A"], ["alpha", "2", "Alpha"], ["zeta", "3", "Zeta"]]);
  });

  it("works with no registry at all (CLI not run yet)", () => {
    expect(orderCustomTabs(found("beta", "alpha"), []).map((t) => t.glyph)).toEqual(["1", "2"]);
  });
});
