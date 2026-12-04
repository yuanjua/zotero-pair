/**
 * Doc-drift guard: every `zotero-pair <cmd>` invocation shown in skills and docs must resolve to a
 * registered command and only use flags that command declares. Agents copy these examples verbatim,
 * so a renamed command or flag would otherwise fail silently at runtime.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { createRegistry } from "../src/cli/index.js";
import type { CommandDef } from "../src/cli/registry.js";
import { SUPPORTED_MODELS } from "../src/rag/embed.js";
import { VECTOR_EXT_VERSION } from "../src/rag/constants.js";
import { MIN_PYTHON, vectorAsset, vectorAssetUrl } from "../src/rag/setup.js";

const ROOT = join(import.meta.dirname, "..");
const GLOBAL_FLAGS = new Set(["json", "fields", "help"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".md")) out.push(p);
  }
  return out;
}

/** Paths in messages/comparisons are POSIX-style on every OS (Windows `relative()` yields backslashes). */
const posix = (p: string) => p.split(sep).join("/");

const INSTALLERS = ["scripts/install.sh", "scripts/install.ps1"].map((f) => join(ROOT, f));

const FILES = [
  ...walk(join(ROOT, "skills")),
  ...walk(join(ROOT, "docs")),
  ...INSTALLERS,
  // Optional contributor/agent notes — checked when present, not required.
  ...["README.md", "AGENTS.md", "DEV.md"].map((f) => join(ROOT, f)).filter(existsSync),
];

/** Join shell line continuations so multi-line commands are checked as one. */
function logicalLines(text: string): { line: string; no: number }[] {
  const raw = text.split("\n");
  const out: { line: string; no: number }[] = [];
  for (let i = 0; i < raw.length; i++) {
    let line = raw[i];
    const no = i + 1;
    while (line.trimEnd().endsWith("\\") && i + 1 < raw.length) line = line.trimEnd().slice(0, -1) + " " + raw[++i];
    out.push({ line, no });
  }
  return out;
}

interface Invocation { file: string; no: number; text: string; command: string; rest: string[] }

function extract(): Invocation[] {
  const found: Invocation[] = [];
  const re = /(?:npx zotero-pair|node dist\/cli\.js)\s+([^`|#\n]+)/g;
  for (const file of FILES) {
    for (const { line, no } of logicalLines(readFileSync(file, "utf-8"))) {
      for (const m of line.matchAll(re)) {
        let text = m[1].trim();
        // A command quoted inside a shell/PowerShell string ("… npx zotero-pair rag setup") leaves a dangling quote.
        if ((text.match(/"/g) ?? []).length % 2 === 1) text = text.slice(0, text.lastIndexOf('"')).trim();
        // Shell-ish tokenisation (quotes kept intact); placeholders like <GROUP> / UPPER are skipped below.
        const tokens = text.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
        const [command, ...rest] = tokens;
        if (!command || !/^[a-z][a-z-]*$/.test(command)) continue;
        found.push({ file: posix(relative(ROOT, file)), no, text: `${command} ${rest.join(" ")}`.trim(), command, rest });
      }
    }
  }
  return found;
}

function declaredFlags(def: CommandDef): Set<string> {
  const names = new Set(GLOBAL_FLAGS);
  for (const f of def.flags ?? []) for (const m of f.name.matchAll(/--([a-z][a-z-]*)/g)) names.add(m[1]);
  return names;
}

describe("docs & skills reference only real commands and flags", () => {
  const reg = createRegistry();
  const invocations = extract();

  it("finds a meaningful number of examples to check", () => {
    expect(invocations.length).toBeGreaterThan(40);
  });

  it("every invocation resolves to a registered command", () => {
    const bad: string[] = [];
    for (const inv of invocations) {
      const r = reg.resolve(inv.command, inv.rest.filter((t) => !t.startsWith("-")));
      if (!r.def && !r.groupHelp) bad.push(`${inv.file}:${inv.no}  zotero-pair ${inv.text}`);
    }
    expect(bad).toEqual([]);
  });

  it("every --flag used is declared by its command", () => {
    const bad: string[] = [];
    for (const inv of invocations) {
      const r = reg.resolve(inv.command, inv.rest.filter((t) => !t.startsWith("-")));
      if (!r.def) continue;
      const allowed = declaredFlags(r.def);
      const used = [...inv.text.replace(/"[^"]*"|'[^']*'/g, " ").matchAll(/--([a-z][a-z-]*)/g)].map((m) => m[1]);
      for (const f of used) if (!allowed.has(f)) bad.push(`${inv.file}:${inv.no}  --${f} not declared by "${r.def.usage.split(" ").slice(0, 3).join(" ")}"`);
    }
    expect(bad).toEqual([]);
  });
});


// ── RAG install/config docs must match the code ──

const read = (rel: string) => readFileSync(join(ROOT, rel), "utf-8");
function walkTs(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== "addon") walkTs(p, out); } else if (name.endsWith(".ts")) out.push(p);
  }
  return out;
}

describe("RAG install & configuration docs match the code", () => {
  const ragDoc = read("docs/reference/rag.md");
  const installDoc = read("docs/guide/install.md");
  const cliDoc = read("docs/reference/cli.md");

  it("the installer scripts' example commands are checked like the docs (guards the regex itself)", () => {
    const fromScripts = extract().filter((i) => i.file.startsWith("scripts/"));
    expect(fromScripts.map((i) => i.text)).toEqual(expect.arrayContaining(["doctor", "rag setup"]));
  });

  it("documents every supported embedding model (RAG reference and setup skill)", () => {
    const setupSkill = read("skills/setup-rag/SKILL.md");
    for (const id of Object.keys(SUPPORTED_MODELS)) {
      expect(ragDoc, `docs/reference/rag.md is missing ${id}`).toContain(id);
      expect(setupSkill, `skills/setup-rag is missing ${id}`).toContain(id);
    }
  });

  it("every shown sqlite-vector download URL uses the version and asset names the code uses", () => {
    const wrong: string[] = [];
    for (const f of [...FILES, join(ROOT, "src/rag/setup.ts")]) {
      for (const m of readFileSync(f, "utf-8").matchAll(/sqlite-vector\/releases\/download\/([0-9][^/\s"')]*)\/(?:vector-[a-z0-9_]+-([0-9][^\s"')]*?)\.tar\.gz)?/g)) {
        const versions = [m[1], m[2]].filter(Boolean);
        if (versions.some((v) => v !== VECTOR_EXT_VERSION)) wrong.push(`${posix(relative(ROOT, f))}: ${m[0]}`);
      }
    }
    expect(wrong).toEqual([]);
    // every published platform asset appears in the manual-install section
    for (const [platform, arch] of [["darwin", "arm64"], ["darwin", "x64"], ["linux", "x64"], ["linux", "arm64"], ["win32", "x64"]] as const) {
      const url = vectorAssetUrl(vectorAsset(platform, arch)!);
      expect(ragDoc, `manual install for ${platform}-${arch}`).toContain(url);
    }
  });

  it("documents every environment variable the code or the installers read", () => {
    const vars = new Set<string>();
    for (const f of walkTs(join(ROOT, "src"))) for (const m of readFileSync(f, "utf-8").matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)) vars.add(m[1]);
    for (const f of INSTALLERS) for (const m of readFileSync(f, "utf-8").matchAll(/\b(ZP_[A-Z_]+)\b/g)) vars.add(m[1]);
    const documented = ragDoc + installDoc + read("docs/guide/development.md");
    const missing = [...vars].filter((v) => !documented.includes(v));
    expect(missing).toEqual([]);
    for (const v of [...vars].filter((x) => x.startsWith("ZP_") && x !== "ZP_CONFIG_PATH")) expect(installDoc, `install.md options table: ${v}`).toContain(v);
  });

  it("documents every rag command and flag in the CLI reference", () => {
    const rows = cliDoc.split("\n").filter((l) => l.startsWith("| `"));
    const missing: string[] = [];
    for (const def of createRegistry().all().filter((d) => d.group === "rag")) {
      const row = rows.find((r) => r.startsWith(`| \`${def.group} ${def.name}`));
      if (!row) { missing.push(`${def.group} ${def.name}`); continue; }
      for (const f of def.flags ?? []) for (const m of f.name.matchAll(/--([a-z][a-z-]*)/g)) {
        if (["json", "fields", "help"].includes(m[1])) continue;
        if (!row.includes(`--${m[1]}`)) missing.push(`${def.group} ${def.name} --${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("every place that states the Python requirement states the one the code enforces", () => {
    const want = `${MIN_PYTHON[0]}.${MIN_PYTHON[1]}+`;
    for (const rel of ["README.md", "docs/guide/install.md", "docs/reference/rag.md"]) {
      expect(read(rel), rel).toContain(want);
      expect(read(rel), `${rel} must not mention the old minimum`).not.toMatch(/Python 3\.9\+|\| 3\.9\+/);
    }
  });

  it("documents the config keys users can set", () => {
    for (const key of ['"model"', '"tabs"', "rag.enabled", "ZP_CONFIG_PATH", ".zotero-pair.json", "config.json"]) expect(ragDoc).toContain(key);
  });
});

describe("REST API, skills and navigation docs match the code", () => {
  const api = read("docs/reference/api.md");
  const skillsDoc = read("docs/reference/skills.md");

  it("documents exactly the endpoints the addon registers", () => {
    const src = read("src/addon/endpoints.ts");
    const registered = new Set([...src.matchAll(/"\/zotero-pair(\/[a-z-]+)"/g)].map((m) => m[1]));
    // Rows of the two endpoint tables: | `/path` | ...
    const documented = new Set([...api.matchAll(/^\| `(\/[a-z-]+)`/gm)].map((m) => m[1]));
    expect([...registered].filter((e) => !documented.has(e)).sort(), "registered but undocumented").toEqual([]);
    expect([...documented].filter((e) => !registered.has(e)).sort(), "documented but not registered").toEqual([]);
  });

  it("never documents an endpoint that evaluates arbitrary code", () => {
    expect(api).not.toMatch(/^\| `\/exec`/m);
  });

  it("documents the event types the addon emits", () => {
    const emitted = new Set<string>();
    for (const f of walkTs(join(ROOT, "src/addon"))) {
      for (const m of readFileSync(f, "utf-8").matchAll(/_pushEvent\(\s*"([a-z-]+)"/g)) emitted.add(m[1]);
    }
    expect(emitted.size).toBeGreaterThan(8);
    // Names built at runtime ("item-" + event) are documented as their concrete forms.
    const missing = [...emitted].filter((t) => !t.endsWith("-") && !api.includes(`\`${t}\``));
    expect(missing).toEqual([]);
  });

  it("lists every skill directory in the skills reference, and nothing else", () => {
    const onDisk = readdirSync(join(ROOT, "skills")).filter((d) => existsSync(join(ROOT, "skills", d, "SKILL.md")));
    const listed = [...skillsDoc.matchAll(/`skills\/([a-z-]+)\/SKILL\.md`/g)].map((m) => m[1]).filter((n) => n !== "your-skill");
    expect([...new Set(listed)].sort()).toEqual(onDisk.sort());
  });

  it("every skill has frontmatter with a name matching its directory and a description", () => {
    for (const d of readdirSync(join(ROOT, "skills"))) {
      const text = read(`skills/${d}/SKILL.md`);
      const fm = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
      expect(fm, d).toMatch(new RegExp(`^name: ${d}$`, "m"));
      expect(fm, d).toMatch(/^description: .{20,}/m);
    }
  });

  it("every skill description is valid YAML (an unquoted value cannot contain \": \" or \" #\")", () => {
    const bad: string[] = [];
    for (const d of readdirSync(join(ROOT, "skills"))) {
      const fm = /^---\n([\s\S]*?)\n---/.exec(read(`skills/${d}/SKILL.md`))?.[1] ?? "";
      const value = /^description: (.*)$/m.exec(fm)?.[1] ?? "";
      const quoted = /^(["']).*\1$/.test(value) || /^[>|]/.test(value);
      if (!quoted && (/: /.test(value) || / #/.test(value))) bad.push(`${d}: ${value.slice(0, 90)}`);
    }
    expect(bad, "strict YAML parsers (and some agent runtimes) reject these frontmatters").toEqual([]);
  });

  it("the sidebar links every docs page, and every link resolves to a page", () => {
    const config = read("docs/.vitepress/config.ts");
    const linked = new Set([...config.matchAll(/link: "(\/[a-z/-]+)"/g)].map((m) => m[1]));
    const pages = walk(join(ROOT, "docs"))
      .map(posix)
      .filter((f) => f.endsWith(".md") && !f.includes("/node_modules/") && !f.includes(".vitepress"))
      .map((f) => "/" + f.slice(posix(join(ROOT, "docs")).length + 1).replace(/\.md$/, ""));
    const unreachable = pages.filter((p) => p !== "/index" && !linked.has(p));
    expect(unreachable, "pages missing from the sidebar").toEqual([]);
    const dead = [...linked].filter((l) => !pages.includes(l));
    expect(dead, "sidebar links without a page").toEqual([]);
  });
});
