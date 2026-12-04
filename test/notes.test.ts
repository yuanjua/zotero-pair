import { describe, it, expect } from "vitest";
import { isZpNote, baseTitleOf } from "../src/addon/notes.js";
import { DEFAULT_TABS, loadConfig } from "../src/config.js";

describe("recognising Zotero Pair notes", () => {
  it("goes by tag: the tab tags and the default tag", () => {
    expect(isZpNote(["ZP-Catalogue"])).toBe(true);
    expect(isZpNote(["ZP-SemanticIndex"])).toBe(true);
    expect(isZpNote(["ZP-Tab:experiments"])).toBe(true);
    expect(isZpNote(["Agent-Summary"])).toBe(true);
    expect(isZpNote(["to-read", "ZP-Tab:critique"])).toBe(true);
  });

  it("ignores notes without one, whatever their title says", () => {
    expect(isZpNote([])).toBe(false);
    expect(isZpNote(["to-read", "methods"])).toBe(false);
    expect(isZpNote(["zp-tab"])).toBe(false);
  });

  it("every tab's own tag counts, so a custom tab's notes are always recognised", () => {
    for (const t of loadConfig().tabs) expect(isZpNote([t.tag])).toBe(true);
    for (const t of DEFAULT_TABS) expect(isZpNote([t.tag])).toBe(true);
  });
});

describe("grouping versions of one note", () => {
  it("drops the version suffix", () => {
    expect(baseTitleOf("Semantic Index v2")).toBe("Semantic Index");
    expect(baseTitleOf("Semantic Index")).toBe("Semantic Index");
    expect(baseTitleOf("Notes about v2 of the model v10")).toBe("Notes about v2 of the model");
  });

  it("treats the title prefix of early releases as the same note", () => {
    expect(baseTitleOf("[ZP-Index] Catalogue v1")).toBe("Catalogue");
    expect(baseTitleOf("[ZP-Index]   Experiments")).toBe("Experiments");
  });

  it("default titles carry no prefix", () => {
    expect(DEFAULT_TABS.map((t) => t.titleTemplate)).toEqual(["Catalogue", "Semantic Index"]);
  });
});
