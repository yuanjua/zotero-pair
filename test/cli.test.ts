import { describe, it, expect } from "vitest";
import { parseArgs, parseJsonFields, isJsonMode } from "../src/cli/args.js";
import { createRegistry } from "../src/cli/index.js";
import { GROUPS } from "../src/cli/registry.js";
import { projectFields, fmtReadPages, fmtReadNote } from "../src/cli/output.js";
import { explainBridgeError } from "../src/cli/commands/ui.js";
import { ragLine } from "../src/cli/commands/note.js";
import { markdownToZoteroHtml, validateNoteHtml, extractAnchors } from "../src/cli/markdown.js";

describe("parseArgs", () => {
  it("parses command", () => {
    const { command } = parseArgs(["ping"]);
    expect(command).toBe("ping");
  });

  it("parses --key value", () => {
    const { flags } = parseArgs(["paper", "view", "--key", "ABC123"]);
    expect(flags.key).toBe("ABC123");
  });

  it("parses --key=value", () => {
    const { flags } = parseArgs(["paper", "view", "--key=ABC123"]);
    expect(flags.key).toBe("ABC123");
  });

  it("parses positional args", () => {
    const { command, positional } = parseArgs(["exec", "return 1"]);
    expect(command).toBe("exec");
    expect(positional).toEqual(["return 1"]);
  });

  it("parses --help as flag", () => {
    const { flags } = parseArgs(["--help"]);
    expect(flags.help).toBe("true");
  });

  it("parses --json as boolean flag", () => {
    const { flags } = parseArgs(["status", "--json"]);
    expect(flags.json).toBe("true");
  });

  it("parses multiple flags", () => {
    const { flags } = parseArgs(["paper", "pages", "--from", "3", "--to", "10"]);
    expect(flags.from).toBe("3");
    expect(flags.to).toBe("10");
  });

  it("handles empty args", () => {
    const { command, positional, flags } = parseArgs([]);
    expect(command).toBe("");
    expect(positional).toEqual([]);
    expect(flags).toEqual({});
  });

  it("parses paper extract with --force flag", () => {
    const { command, positional, flags } = parseArgs(["paper", "extract", "--key", "ABC", "--force"]);
    expect(command).toBe("paper");
    expect(positional).toEqual(["extract"]);
    expect(flags.key).toBe("ABC");
    expect(flags.force).toBe("true");
  });

  it("parses note complete with markdown files, --key and --message", () => {
    const { command, positional, flags } = parseArgs([
      "note", "complete", "--catalogue-md", "/tmp/cat.md", "--semantic-md", "/tmp/sem.md",
      "--key", "XYZ", "--message", "Done!",
    ]);
    expect(command).toBe("note");
    expect(positional).toEqual(["complete"]);
    expect(flags["catalogue-md"]).toBe("/tmp/cat.md");
    expect(flags["semantic-md"]).toBe("/tmp/sem.md");
    expect(flags.key).toBe("XYZ");
    expect(flags.message).toBe("Done!");
  });

  it("parses paper ingest with --key and --json", () => {
    const { command, positional, flags } = parseArgs(["paper", "ingest", "--key", "ABC123", "--json"]);
    expect(command).toBe("paper");
    expect(positional).toEqual(["ingest"]);
    expect(flags.key).toBe("ABC123");
    expect(flags.json).toBe("true");
  });

  it("handles boolean flags without swallowing positional args", () => {
    const { command, positional, flags } = parseArgs(["note", "list", "--all", "ABC123"]);
    expect(command).toBe("note");
    expect(flags.all).toBe("true");
    expect(positional).toEqual(["list", "ABC123"]);
  });

  it("parses --json=field1,field2 and --fields", () => {
    const a = parseArgs(["paper", "ingest", "--json=meta,anchors"]);
    expect(isJsonMode(a.flags)).toBe(true);
    expect(parseJsonFields(a.flags)).toEqual(["meta", "anchors"]);

    const b = parseArgs(["paper", "view", "--fields", "meta,totalPages"]);
    expect(isJsonMode(b.flags)).toBe(true);
    expect(parseJsonFields(b.flags)).toEqual(["meta", "totalPages"]);
  });
});

describe("CommandRegistry (gh-style progressive CLI)", () => {
  const reg = createRegistry();

  it("resolves hierarchical group + subcommand", () => {
    const r = reg.resolve("paper", ["ingest", "ABC123"]);
    expect(r.def?.group).toBe("paper");
    expect(r.def?.name).toBe("ingest");
    expect(r.restPositional).toEqual(["ABC123"]);
  });

  it("resolves new P2 collection list & library search commands", () => {
    expect(reg.resolve("collection", ["list"]).def?.name).toBe("list");
    expect(reg.resolve("library", ["search", "Mamba"]).def?.name).toBe("search");
    expect(reg.resolve("doctor", []).def?.name).toBe("doctor");
  });

  it("no longer resolves legacy dot-notation or v0.1 bare aliases", () => {
    for (const legacy of ["paper.ingest", "action.complete", "focus.read-around", "reader", "paper.collection", "ingest", "sync"]) {
      expect(reg.resolve(legacy, []).def, legacy).toBeUndefined();
    }
  });

  it("points legacy names at their canonical replacement via typo suggestion", () => {
    expect(reg.suggest("paper.ingest")).toBe("paper ingest");
    expect(reg.suggest("rag.search")).toBe("rag search");
  });

  it("registers every command under a known group with a unique canonical name", () => {
    const groups = new Set(GROUPS.map((g) => g.name));
    const names = reg.all().map((c) => (c.group && c.group !== "advanced" ? `${c.group} ${c.name}` : c.name));
    expect(new Set(names).size).toBe(names.length);
    for (const c of reg.all()) {
      expect(groups.has(c.group), `${c.group} ${c.name}`).toBe(true);
      expect("aliases" in c, `${c.group} ${c.name} still declares aliases`).toBe(false);
    }
    expect(names).toContain("note sync");
    expect(names).not.toContain("ui config");
  });

  it("returns groupHelp when only group name is provided", () => {
    const r = reg.resolve("paper", []);
    expect(r.groupHelp).toBe("paper");
    expect(reg.formatGroupHelp("paper")).toContain("ingest");
  });

  it("formats per-command help with flags and examples", () => {
    const def = reg.resolve("note", ["create"]).def!;
    const help = reg.formatCommandHelp(def);
    expect(help).toContain("--catalogue-md");
    expect(help).toContain("--dry-run");
    expect(help).toContain("EXAMPLES");
  });

  it("suggests close commands for typos", () => {
    expect(reg.suggest("paper ingst")).toBe("paper ingest");
    expect(reg.suggest("doctr")).toBe("doctor");
  });
});

describe("projectFields", () => {
  it("projects selected keys from objects and arrays", () => {
    expect(projectFields({ a: 1, b: 2, c: 3 }, ["a", "c"])).toEqual({ a: 1, c: 3 });
    expect(projectFields([{ a: 1, b: 2 }, { a: 3, b: 4 }], ["a"])).toEqual([{ a: 1 }, { a: 3 }]);
  });
});

describe("markdownToZoteroHtml & validateNoteHtml", () => {
  it("converts markdown with zotero jump links to safe HTML", () => {
    const md = [
      "# [ZP-Index] Semantic Index",
      "",
      "## Core Idea",
      "**↳ Why does selection matter?**",
      "",
      "See [Figure 3 (p.5)](zotero://note/jump?page=5&target=Figure%203) for details.",
      "",
      "*Selection bridges efficiency and expressivity.*",
    ].join("\n");
    const html = markdownToZoteroHtml(md);
    expect(html).toContain("<h1>[ZP-Index] Semantic Index</h1>");
    expect(html).toContain("<h2>Core Idea</h2>");
    expect(html).toContain("<b>↳ Why does selection matter?</b>");
    expect(html).toContain('<a href="zotero://note/jump?page=5&target=Figure%203">Figure 3 (p.5)</a>');
    expect(html).toContain("<i>Selection bridges efficiency and expressivity.</i>");
  });

  it("passes through existing HTML untouched", () => {
    const raw = "<h1>[ZP-Index] Catalogue</h1>\n<p>Test</p>";
    expect(markdownToZoteroHtml(raw)).toBe(raw);
  });

  it("catches out-of-range jump links and raw LaTeX", () => {
    const bad = '<p>See <a href="zotero://note/jump?page=99">p.99</a> and $x^2 + y^2$</p>';
    const res = validateNoteHtml(bad, { totalPages: 12 });
    expect(res.valid).toBe(false);
    expect(res.issues.some((i) => i.rule === "page_out_of_range" && i.severity === "error")).toBe(true);
    expect(res.issues.some((i) => i.rule === "raw_latex" && i.severity === "warning")).toBe(true);
  });

  it("extracts anchors with exact page numbers", () => {
    const md = "<!-- PAGE 3 -->\n## 2.1 Architecture\n<!-- PAGE 4 -->\nFigure 2: Overview";
    const anchors = extractAnchors(md);
    expect(anchors).toEqual([
      { type: "section", label: "2.1 Architecture", page: 3 },
      { type: "figure", label: "Figure 2", page: 4 },
    ]);
  });
});

describe("human-readable formatters", () => {
  it("fmtReadPages says which pages the reader has not loaded instead of staying silent", () => {
    const out = fmtReadPages({ itemKey: "K", from: 1, to: 8, totalPages: 34, hasMore: true, pages: [{ page: 7, text: "x" }, { page: 8, text: "y" }], notLoaded: [1, 2, 3, 4, 6] });
    expect(out).toContain("Not loaded in the reader: p.1-4, 6");
    expect(out).toContain("zp paper read");
    expect(fmtReadPages({ itemKey: "K", from: 7, to: 8, totalPages: 34, hasMore: true, pages: [{ page: 7, text: "x" }] })).not.toContain("Not loaded");
  });

  it("fmtReadNote does not repeat a version the note title already carries", () => {
    const base = { title: "S", itemKey: "K", totalVersions: 1 };
    const titled = fmtReadNote({ ...base, notes: [{ title: "[ZP-Index] Catalogue v2", version: 2, key: "N1", charCount: 5, text: "t" }] });
    expect(titled).toContain("--- [ZP-Index] Catalogue v2 (N1, 5 chars) ---");
    const bare = fmtReadNote({ ...base, notes: [{ title: "[ZP-Index] Catalogue", version: 2, key: "N1", charCount: 5, text: "t" }] });
    expect(bare).toContain("--- [ZP-Index] Catalogue v2 (N1, 5 chars) ---");
  });

  it("ragLine reports skipped RAG indexing instead of staying silent", () => {
    expect(ragLine(undefined, "K")).toBeNull();
    expect(ragLine({ indexed: true, chunks: 12 }, "K")).toBe("RAG indexed: 12 chunks");
    const skipped = ragLine({ indexed: false, chunks: 0, error: "RAG database x uses an outdated schema (v0, expected v1)." }, "ABC123")!;
    expect(skipped).toContain("RAG indexing skipped: RAG database x uses an outdated schema");
    expect(skipped).toContain("notes were saved");
    expect(skipped).toContain("zp rag index ABC123");
  });

  it("explainBridgeError maps each Debug Bridge failure to a distinct code, exit and fix", () => {
    const U = "http://127.0.0.1:23119";
    const cases: Array<[number, string, string, number]> = [
      [0, "fetch failed", "not_connected", 3],
      [404, "", "bridge_not_installed", 4],
      [500, "debug-bridge token not configured", "bridge_token_unset", 4],
      [401, "invalid bearer token", "bridge_token_rejected", 2],
      [500, "debug-bridge failed: Error: boom\nanonymous@jar:file:///x line 3", "script_error", 1],
    ];
    for (const [status, body, code, exit] of cases) {
      const e = explainBridgeError(status, body, U);
      expect([e.code, e.exit]).toEqual([code, exit]);
      expect(e.message).not.toContain("\n");
      expect(e.suggestion.length).toBeGreaterThan(10);
    }
    expect(explainBridgeError(500, "debug-bridge failed: Error: boom\nstack", U).message).toBe("script threw: Error: boom");
  });
});
