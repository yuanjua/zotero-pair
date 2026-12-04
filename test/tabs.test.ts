import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addTab, removeTab, loadConfig } from "../src/config.js";

describe("tab add: re-running changes only what you pass", () => {
  let dir: string;
  let cfgPath: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "zp-tabs-test-"));
    cfgPath = join(dir, "config.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("creates a tab with sensible defaults", () => {
    const { tab, created } = addTab({ id: "experiments" }, cfgPath);
    expect(created).toBe(true);
    expect(tab).toMatchObject({
      id: "experiments",
      label: "Experiments",
      tag: "ZP-Tab:experiments",
      titleTemplate: "[ZP-Index] Experiments",
      rag: { enabled: true },
    });
  });

  it("changing only the RAG setting keeps label, description and title", () => {
    addTab({ id: "experiments", label: "Ablations", description: "Tables and metrics" }, cfgPath);
    const { tab, created } = addTab({ id: "experiments", ragEnabled: false }, cfgPath);
    expect(created).toBe(false);
    expect(tab).toMatchObject({ label: "Ablations", description: "Tables and metrics", rag: { enabled: false } });
    expect(tab.titleTemplate).toBe("[ZP-Index] Ablations");
  });

  it("changing only the label keeps the RAG setting, and retitles the notes", () => {
    addTab({ id: "scratch", ragEnabled: false }, cfgPath);
    const { tab } = addTab({ id: "scratch", label: "Scratchpad" }, cfgPath);
    expect(tab).toMatchObject({ label: "Scratchpad", titleTemplate: "[ZP-Index] Scratchpad", rag: { enabled: false } });
  });

  it("persists across a reload and removes cleanly", () => {
    addTab({ id: "experiments", label: "Experiments" }, cfgPath);
    expect(loadConfig(cfgPath).tabs.map((t) => t.id)).toContain("experiments");
    expect(removeTab("experiments", cfgPath).removed).toBe(true);
    expect(loadConfig(cfgPath).tabs.map((t) => t.id)).not.toContain("experiments");
  });

  it("a bad id throws and leaves config.json untouched", () => {
    addTab({ id: "a" }, cfgPath);
    const before = readFileSync(cfgPath, "utf8");
    expect(() => addTab({ id: "!!!" }, cfgPath)).toThrow(/Invalid tab id/);
    expect(readFileSync(cfgPath, "utf8")).toBe(before);
  });
});
