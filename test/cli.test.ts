import { describe, it, expect } from "vitest";

// Extract parseArgs from cli.ts for testing.
// Since the CLI is a script with side effects, we re-implement the pure functions here.
// These must stay in sync with client/src/cli.ts.

function parseArgs(argv: string[]): {
  command: string;
  positional: string[];
  flags: Record<string, string>;
} {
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
      if (key === "help") { flags.help = "true"; continue; }
      if (key === "no-navigate" || key === "force") { flags[key] = "true"; continue; }
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) { flags[key] = next; i++; }
      else { flags[key] = "true"; }
    } else if (arg === "-h") {
      flags.help = "true";
    } else {
      positional.push(arg);
    }
  }
  return { command, positional, flags };
}

describe("parseArgs", () => {
  it("parses command", () => {
    const { command } = parseArgs(["reader"]);
    expect(command).toBe("reader");
  });

  it("parses --key value", () => {
    const { flags } = parseArgs(["item", "--key", "ABC123"]);
    expect(flags.key).toBe("ABC123");
  });

  it("parses --key=value", () => {
    const { flags } = parseArgs(["item", "--key=ABC123"]);
    expect(flags.key).toBe("ABC123");
  });

  it("parses positional args", () => {
    const { command, positional } = parseArgs(["navigate", "5"]);
    expect(command).toBe("navigate");
    expect(positional).toEqual(["5"]);
  });

  it("parses --help as flag", () => {
    const { flags } = parseArgs(["--help"]);
    expect(flags.help).toBe("true");
  });

  it("parses -h as help", () => {
    const { flags } = parseArgs(["-h"]);
    expect(flags.help).toBe("true");
  });

  it("parses --no-navigate as boolean flag", () => {
    const { flags } = parseArgs(["search", "--query", "test", "--no-navigate"]);
    expect(flags["no-navigate"]).toBe("true");
    expect(flags.query).toBe("test");
  });

  it("parses --force as boolean flag", () => {
    const { flags } = parseArgs(["screenshot", "--force"]);
    expect(flags.force).toBe("true");
  });

  it("handles flag without value at end", () => {
    const { flags } = parseArgs(["collection", "--source"]);
    expect(flags.source).toBe("true");
  });

  it("handles multiple flags", () => {
    const { flags } = parseArgs(["pagetext", "--page", "3", "--detail", "lines"]);
    expect(flags.page).toBe("3");
    expect(flags.detail).toBe("lines");
  });

  it("handles empty args", () => {
    const { command, positional, flags } = parseArgs([]);
    expect(command).toBe("");
    expect(positional).toEqual([]);
    expect(flags).toEqual({});
  });

  it("handles mixed positional and flags", () => {
    const { command, positional, flags } = parseArgs([
      "annotate",
      "--text",
      "Key point",
      "--page",
      "4",
      "--comment",
      "Important",
    ]);
    expect(command).toBe("annotate");
    expect(flags.text).toBe("Key point");
    expect(flags.page).toBe("4");
    expect(flags.comment).toBe("Important");
  });
});
