/**
 * UI & Advanced commands: explicit user-facing navigation, notifications, watch, exec.
 */

import type { CommandDef } from "../registry.js";
import { CliError, EXIT_CODES, emit, intFlag, fmtOk, fmtFind, type D } from "../output.js";

/**
 * Turn a failed Debug Bridge call into an actionable CLI error. Pure — unit-tested.
 * Status 0 = transport failure; 404 = add-on missing; 500 "token not configured" = pref unset;
 * 401 = wrong/missing bearer token; any other failure is the script itself throwing.
 */
export function explainBridgeError(
  status: number,
  body: string,
  baseUrl: string,
): { code: string; message: string; suggestion: string; exit: (typeof EXIT_CODES)[keyof typeof EXIT_CODES] } {
  const first = body.split("\n")[0].trim() || `HTTP ${status}`;
  const doc = "See docs/guide/development.md#debug-bridge";
  if (status === 0) {
    return { code: "not_connected", message: `Cannot reach Zotero at ${baseUrl} (${first})`, suggestion: "Start Zotero, then retry.", exit: EXIT_CODES.NOT_CONNECTED };
  }
  if (status === 404) {
    return { code: "bridge_not_installed", message: "Debug Bridge add-on is not installed in Zotero (HTTP 404).", suggestion: `Install the Debug Bridge add-on in Zotero. ${doc}`, exit: EXIT_CODES.MISSING_DEP };
  }
  if (status === 500 && /token not configured/i.test(body)) {
    return { code: "bridge_token_unset", message: "Debug Bridge has no token configured.", suggestion: `In Zotero: Tools → Developer → Run JavaScript: Zotero.Prefs.set("debug-bridge.token", "dev"). ${doc}`, exit: EXIT_CODES.MISSING_DEP };
  }
  if (status === 401) {
    return { code: "bridge_token_rejected", message: `Debug Bridge rejected the token (${first}).`, suggestion: `Set ZOTERO_BRIDGE_TOKEN to the value of the debug-bridge.token pref. ${doc}`, exit: EXIT_CODES.USAGE };
  }
  return {
    code: "script_error",
    message: first.replace(/^debug-bridge failed:\s*/i, "script threw: "),
    suggestion: "The script runs as an async function body: use 'return' to send a result back (it must be JSON-serializable).",
    exit: EXIT_CODES.RUNTIME,
  };
}

export const uiCommands: CommandDef[] = [
  {
    group: "ui",
    name: "jump",
    summary: "Jump the active reader to a 1-indexed page (ONLY when user asks)",
    usage: "zp ui jump <PAGE>",
    examples: ["zp ui jump 5"],
    run: async ({ zp, positional, flags, json, fields }) => {
      const pageStr = positional[0] || flags.page;
      if (!pageStr) {
        throw new CliError("missing_param", "Page number required (1-indexed)", "Usage: zp ui jump 5", EXIT_CODES.USAGE);
      }
      emit(await zp.jumpTo(intFlag(pageStr, "page")), fmtOk, json, fields);
    },
  },
  {
    group: "ui",
    name: "tab",
    summary: "Switch to an open reader tab by 0-based index or --tabId",
    usage: "zp ui tab <INDEX> [--tabId ID]",
    examples: ["zp ui tab 2"],
    run: async ({ zp, positional, flags, json, fields }) => {
      const indexStr = positional[0] || flags.index;
      if (indexStr === undefined && !flags.tabId) {
        throw new CliError("missing_param", "Tab index (0-based) or --tabId required", "Run 'zp tabs' to list open tabs.", EXIT_CODES.USAGE);
      }
      if (flags.tabId) {
        emit(await zp.rawPost("/open-tab", { tabId: flags.tabId }), fmtOk, json, fields);
      } else {
        emit(await zp.openTab(intFlag(indexStr, "index")), fmtOk, json, fields);
      }
    },
  },
  {
    group: "ui",
    name: "search",
    summary: "Full-text search in PDF and navigate reader to first match",
    usage: "zp ui search <QUERY> [--max-results N]",
    examples: ['zp ui search "Theorem 1"'],
    run: async ({ zp, positional, flags, json, fields }) => {
      const query = flags.query || positional.join(" ");
      if (!query) {
        throw new CliError("missing_param", "Query is required", 'Usage: zp ui search "Theorem 1"', EXIT_CODES.USAGE);
      }
      emit(
        await zp.search(query, { maxResults: intFlag(flags["max-results"] || "50", "max-results"), navigate: true }),
        fmtFind,
        json,
        fields,
      );
    },
  },
  {
    group: "ui",
    name: "toast",
    summary: "Show a Zotero toast notification",
    usage: "zp ui toast <MESSAGE> [--headline TITLE]",
    examples: ['zp ui toast "Notes saved"'],
    run: async ({ zp, positional, flags, json, fields }) => {
      const message = flags.message || positional.join(" ");
      if (!message) {
        throw new CliError("missing_param", "Message is required", 'Usage: zp ui toast "Done"', EXIT_CODES.USAGE);
      }
      emit(await zp.toast(message, flags.headline || "Agent"), fmtOk, json, fields);
    },
  },
  {
    group: "ui",
    name: "done",
    summary: "Signal skill completion to Zotero UI",
    usage: "zp ui done [MESSAGE] [--skill NAME]",
    flags: [
      { name: "--message MSG", description: "Completion message (or pass as positional arg; default: Done)" },
      { name: "--skill NAME", description: "Name of the skill that completed" },
    ],
    examples: ['zp ui done "Explained section 3.2" --skill zotero-pair-explain'],
    run: async ({ zp, positional, flags, json, fields }) => {
      const message = flags.message || positional.join(" ") || "Done";
      emit(await zp.done(message, flags.skill || ""), fmtOk, json, fields);
    },
  },
  {
    group: "advanced",
    name: "watch",
    summary: "Poll Zotero for skill-trigger events (item context menu) and print them as NDJSON",
    usage: "zp watch [--wait SECONDS]",
    flags: [{ name: "--wait N", description: "Polling interval in seconds (default: 2) — not a server-side hold" }],
    examples: ["zp watch --wait 5"],
    run: async ({ zp, flags }) => {
      const interval = flags.wait ? intFlag(flags.wait, "wait") * 1000 : 2000;
      console.error(`Watching for events every ${interval / 1000}s (Ctrl+C to stop)...`);
      let lastTs = Date.now();
      // eslint-disable-next-line no-constant-condition
      while (true) {
        try {
          const data = await zp.events(lastTs);
          for (const ev of data.events) {
            if (ev.type !== "ui-trigger-skill") continue;
            console.log(JSON.stringify(ev));
          }
          lastTs = Date.now();
        } catch { /* connection lost — retry */ }
        await new Promise((r) => setTimeout(r, interval));
      }
    },
  },
  {
    group: "advanced",
    name: "exec",
    summary: "Execute arbitrary JS inside Zotero via Debug Bridge (dev only)",
    usage: 'zp exec "return Zotero.version"',
    examples: ['zp exec "return Zotero.version"'],
    run: async ({ zp, positional, json, fields }) => {
      const script = positional.join(" ");
      if (!script) {
        throw new CliError("missing_param", "Provide JS to execute", 'Usage: zp exec "return Zotero.version"', EXIT_CODES.USAGE);
      }
      const r = await zp.bridge.execute(script);
      if (!r.ok) {
        const e = explainBridgeError(r.status, r.error ?? "", zp.bridge.baseUrl);
        throw new CliError(e.code, e.message, e.suggestion, e.exit);
      }
      emit(r.data, (d: D) => JSON.stringify(d, null, 2), json, fields);
    },
  },
];
