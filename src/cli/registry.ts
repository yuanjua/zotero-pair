/**
 * Hierarchical command registry (`gh`-style: `zp <group> <subcmd>`)
 * with progressive `--help` and typo suggestions.
 */

import type { ZoteroPairClient } from "../sdk/index.js";

export interface FlagDoc {
  name: string;
  description: string;
}

export interface CommandContext {
  zp: ZoteroPairClient;
  positional: string[];
  flags: Record<string, string>;
  json: boolean;
  fields: string[] | null;
}

export interface CommandDef {
  /** Command group (e.g. "paper", "note", "rag", "ui", "collection", "library", or "" for top-level) */
  group: string;
  /** Subcommand name within group (or top-level command name when group === "") */
  name: string;
  /** One-line summary */
  summary: string;
  /** Usage signature */
  usage: string;
  /** Supported flags */
  flags?: FlagDoc[];
  /** Concrete usage examples */
  examples?: string[];
  /** Whether command is strictly read-only / non-disruptive */
  readOnly?: boolean;
  /** Handler */
  run: (ctx: CommandContext) => Promise<void>;
}

export interface GroupInfo {
  name: string;
  title: string;
  description: string;
}

export const GROUPS: GroupInfo[] = [
  { name: "", title: "CORE", description: "Connection, status & environment diagnostics" },
  { name: "paper", title: "PAPER (read-only, never changes viewport)", description: "Explore papers, extract full text, search, and capture pages" },
  { name: "note", title: "NOTE & ANNOTATE (write data, no viewport change)", description: "Read, validate, and create Zotero notes & highlights" },
  { name: "tab", title: "TABS (config-driven custom note views)", description: "List, add, and remove custom note tabs in ~/.zpdb/config.json" },
  { name: "collection", title: "COLLECTION", description: "List collections and inspect collection items" },
  { name: "library", title: "LIBRARY", description: "Search metadata across your entire Zotero library" },
  { name: "rag", title: "RAG (local semantic search at ~/.zpdb)", description: "Hybrid vector + BM25 search across indexed papers" },
  { name: "ui", title: "UI (explicit user navigation ONLY)", description: "Jump to pages, switch tabs, and show notifications" },
  { name: "advanced", title: "ADVANCED", description: "Event stream and dev bridge execution" },
];

/** Canonical invocation: `<group> <name>`, or just `<name>` for top-level / advanced commands. */
function fullName(def: Pick<CommandDef, "group" | "name">): string {
  return def.group && def.group !== "advanced" ? `${def.group} ${def.name}` : def.name;
}

export class CommandRegistry {
  private commands: CommandDef[] = [];
  private byFullName = new Map<string, CommandDef>();

  register(def: CommandDef): void {
    this.commands.push(def);
    this.byFullName.set(fullName(def), def);
  }

  registerAll(defs: CommandDef[]): void {
    for (const d of defs) this.register(d);
  }

  /** All registered commands (registration order). */
  all(): readonly CommandDef[] {
    return this.commands;
  }

  getGroupNames(): string[] {
    return GROUPS.map((g) => g.name).filter((n) => n && n !== "advanced");
  }

  hasGroup(name: string): boolean {
    return this.getGroupNames().includes(name);
  }

  /**
   * Resolve `zp <group> <subcmd> ...` or a top-level command (`zp ping`, `zp status`, ...).
   * Returns matched command + remaining positional args, or a group name for group help.
   */
  resolve(command: string, positional: string[]): {
    def?: CommandDef;
    groupHelp?: string;
    restPositional: string[];
  } {
    if (!command) return { restPositional: positional };

    // 1. Hierarchical: `zp <group> <subcmd>`
    if (this.hasGroup(command)) {
      const sub = positional[0];
      if (!sub) return { groupHelp: command, restPositional: [] };
      const full = `${command} ${sub}`;
      const def = this.byFullName.get(full);
      if (def) return { def, restPositional: positional.slice(1) };
      return { restPositional: positional };
    }

    // 2. Top-level exact match (e.g. `status`, `ping`, `doctor`, `watch`, `exec`)
    const top = this.byFullName.get(command);
    if (top) return { def: top, restPositional: positional };

    return { restPositional: positional };
  }

  /** Print global top-level help (clean, `gh`-style overview). */
  formatGlobalHelp(): string {
    const lines: string[] = [
      "zp (zotero-pair) — Agent-first CLI for Zotero reading, notes & semantic search",
      "",
      "USAGE",
      "  zp <command> [subcommand] [flags]",
      "  zp <group> --help           Show commands in a group",
      "  zp <group> <cmd> --help     Show detailed flags & examples for a command",
      "",
    ];

    for (const g of GROUPS) {
      const cmds = this.commands.filter((c) => c.group === g.name);
      if (!cmds.length) continue;
      lines.push(g.title);
      for (const c of cmds) lines.push(`  ${fullName(c).padEnd(24)} ${c.summary}`);
      lines.push("");
    }

    lines.push("GLOBAL FLAGS");
    lines.push("  --json[=f1,f2]           Structured JSON output (optional comma-separated field projection)");
    lines.push("  --fields f1,f2           Select specific JSON fields (implies --json)");
    lines.push("  --help, -h               Show help for any group or command");
    lines.push("");
    lines.push("EXIT CODES");
    lines.push("  0=ok  1=runtime  2=usage  3=not_connected  4=missing_dep  5=validation");
    lines.push("");
    lines.push("NOTES");
    lines.push("  • All page numbers are 1-indexed.");
    lines.push("  • Env: ZOTERO_BASE_URL (default: http://127.0.0.1:23119)");
    return lines.join("\n");
  }

  /** Print help for a specific command group (`zp paper --help`). */
  formatGroupHelp(group: string): string {
    const info = GROUPS.find((g) => g.name === group);
    const cmds = this.commands.filter((c) => c.group === group);
    const lines: string[] = [
      `zp ${group} — ${info?.description || group}`,
      "",
      "USAGE",
      `  zp ${group} <command> [flags]`,
      "",
      "COMMANDS",
    ];
    for (const c of cmds) {
      lines.push(`  ${c.name.padEnd(20)} ${c.summary}`);
    }
    lines.push("");
    lines.push(`Run 'zp ${group} <command> --help' for detailed flags and examples.`);
    return lines.join("\n");
  }

  /** Print detailed help for a single command (`zp paper ingest --help`). */
  formatCommandHelp(def: CommandDef): string {
    const lines: string[] = [
      `zp ${fullName(def)} — ${def.summary}`,
      "",
      "USAGE",
      `  ${def.usage}`,
    ];
    if (def.flags?.length) {
      lines.push("", "FLAGS");
      for (const f of def.flags) {
        lines.push(`  ${f.name.padEnd(24)} ${f.description}`);
      }
    }
    lines.push("  --json[=f1,f2]".padEnd(26) + "Structured JSON output (optional field filter)");
    lines.push("  --help, -h".padEnd(26) + "Show this help");
    if (def.examples?.length) {
      lines.push("", "EXAMPLES");
      for (const ex of def.examples) lines.push(`  ${ex}`);
    }
    return lines.join("\n");
  }

  /** Suggest closest known command for typos. */
  suggest(input: string): string | null {
    const candidates = [
      ...this.byFullName.keys(),
      ...this.getGroupNames(),
    ];
    let best: string | null = null;
    let bestDist = Infinity;
    for (const c of candidates) {
      const d = levenshtein(input, c);
      if (d < bestDist && d <= Math.max(3, Math.floor(c.length / 2))) {
        bestDist = d;
        best = c;
      }
    }
    return best;
  }
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}
