/**
 * CLI argument parser — supports hierarchical `zp <group> <subcmd>`.
 */

export const BOOLEAN_FLAGS = new Set([
  "help",
  "json",
  "force",
  "navigate",
  "all",
  "dry-run",
  "index",
  "unindexed",
  "no-toast",
  "status",
  "by-tab",
  "no-rag",
]);

export interface ParsedArgs {
  command: string;
  positional: string[];
  flags: Record<string, string>;
}

/**
 * Parse CLI argv into { command, positional, flags }.
 * Supports `--json=field1,field2`, `--key=value`, and proper boolean flags.
 */
export function parseArgs(argv: string[]): ParsedArgs {
  const flags: Record<string, string> = {};
  const positional: string[] = [];
  let command = "";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!command && !arg.startsWith("-")) {
      command = arg;
    } else if (arg.startsWith("--")) {
      const eqIdx = arg.indexOf("=");
      if (eqIdx > 2) {
        flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
        continue;
      }
      const key = arg.slice(2);
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = "true";
        continue;
      }
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = "true";
      }
    } else if (arg === "-h") {
      flags.help = "true";
    } else {
      positional.push(arg);
    }
  }
  return { command, positional, flags };
}

/** Extract requested JSON fields from `--json=a,b` or `--fields a,b`. */
export function parseJsonFields(flags: Record<string, string>): string[] | null {
  const raw = flags.fields || (flags.json && flags.json !== "true" ? flags.json : "");
  if (!raw) return null;
  const fields = raw.split(",").map((s) => s.trim()).filter(Boolean);
  return fields.length ? fields : null;
}

/** Whether JSON output mode is active (`--json`, `--json=a,b`, or `--fields a,b`). */
export function isJsonMode(flags: Record<string, string>): boolean {
  return Boolean(flags.json || flags.fields);
}
