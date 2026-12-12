/**
 * CLI orchestrator: builds the command registry, resolves progressive `--help`,
 * dispatches commands, and enforces uniform structured error envelopes & exit codes.
 */

import { createClient } from "../sdk/index.js";
import { parseArgs, parseJsonFields, isJsonMode } from "./args.js";
import { CliError, EXIT_CODES, emitError } from "./output.js";
import { CommandRegistry } from "./registry.js";
import { statusCommands } from "./commands/status.js";
import { paperCommands } from "./commands/paper.js";
import { noteCommands } from "./commands/note.js";
import { tabCommands } from "./commands/tab.js";
import { libraryCommands } from "./commands/library.js";
import { ragCommands } from "./commands/rag.js";
import { uiCommands } from "./commands/ui.js";

export function createRegistry(): CommandRegistry {
  const reg = new CommandRegistry();
  reg.registerAll(statusCommands);
  reg.registerAll(paperCommands);
  reg.registerAll(noteCommands);
  reg.registerAll(tabCommands);
  reg.registerAll(libraryCommands);
  reg.registerAll(ragCommands);
  reg.registerAll(uiCommands);
  return reg;
}

export async function runCli(argv: string[]): Promise<void> {
  const registry = createRegistry();
  const { command: rawCmd, positional, flags } = parseArgs(argv);
  const json = isJsonMode(flags);
  const fields = parseJsonFields(flags);
  const wantsHelp = flags.help === "true";

  // Global help when no command is given
  if (!rawCmd) {
    console.log(registry.formatGlobalHelp());
    return;
  }

  const { def, groupHelp, restPositional } = registry.resolve(rawCmd, positional);

  // Progressive help: command-level → group-level → global
  if (wantsHelp) {
    if (def) {
      console.log(registry.formatCommandHelp(def));
    } else if (groupHelp || registry.hasGroup(rawCmd)) {
      console.log(registry.formatGroupHelp(groupHelp || rawCmd));
    } else {
      console.log(registry.formatGlobalHelp());
    }
    return;
  }

  // `zp paper` without subcommand → print group help
  if (groupHelp) {
    console.log(registry.formatGroupHelp(groupHelp));
    return;
  }

  if (!def) {
    const attempted = registry.hasGroup(rawCmd) && positional[0] ? `${rawCmd} ${positional[0]}` : rawCmd;
    const suggestion = registry.suggest(attempted);
    emitError(
      "unknown_command",
      `Unknown command: "${attempted}"`,
      suggestion
        ? `Did you mean "zp ${suggestion}"? Or run "zp --help".`
        : `Run "zp --help" for the full command list.`,
      json,
      EXIT_CODES.USAGE,
    );
    return;
  }

  const zp = createClient({
    token: process.env.ZOTERO_BRIDGE_TOKEN,
    baseUrl: process.env.ZOTERO_BASE_URL,
  });

  try {
    await def.run({ zp, positional: restPositional, flags, json, fields });
  } catch (e) {
    if (e instanceof CliError) {
      emitError(e.code, e.message, e.suggestion, json, e.exitCode);
      return;
    }
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("ECONNREFUSED") || msg.includes("fetch failed")) {
      emitError(
        "not_connected",
        `Connection refused at ${process.env.ZOTERO_BASE_URL || "http://127.0.0.1:23119"}`,
        "Start Zotero with the Zotero Pair addon installed, then run 'zp doctor'. If Zotero is already running, its local server may be off or its port taken: see https://yuanjua.github.io/zotero-pair/reference/troubleshooting",
        json,
        EXIT_CODES.NOT_CONNECTED,
      );
    } else if (msg.includes("outdated schema")) {
      emitError(
        "rag_schema_outdated",
        msg.split("\n")[0],
        "The RAG index is a rebuildable cache: delete ~/.zpdb/rag.db, then re-index with 'zp rag index-collection'.",
        json,
        EXIT_CODES.RUNTIME,
      );
    } else if (msg.includes("No module named")) {
      emitError(
        "missing_dependency",
        msg,
        "Run: zp rag setup  (or 'zp doctor' to inspect your environment)",
        json,
        EXIT_CODES.MISSING_DEP,
      );
    } else {
      emitError("runtime_error", msg, "Check the command arguments or run with --help / --json for details.", json, EXIT_CODES.RUNTIME);
    }
  }
}
