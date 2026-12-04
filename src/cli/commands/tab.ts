/**
 * Tab configuration commands: `zp tab list`, `zp tab add`, `zp tab remove`.
 *
 * Lets users or agents personalize note tabs via ~/.zpdb/config.json (or .zotero-pair.json),
 * keeping `catalogue` and `semantic_index` as built-in defaults. Each change is pushed to the running
 * addon so the reader toolbar button (icon, or its number when no icon is set) appears right away.
 */

import type { CommandDef } from "../registry.js";
import { CliError, EXIT_CODES, emit, type D } from "../output.js";
import {
  loadConfig,
  resolveConfigPath,
  addTab,
  removeTab,
  type TabConfig,
  type ZoteroPairConfig,
  customTabsForAddon,
} from "../../config.js";
import { syncTabsToAddon } from "../tabs-sync.js";

/** What the reader toolbar shows for a tab: a built-in glyph, the custom icon, or the tab's number. */
function buttonOf(t: TabConfig, cfg: ZoteroPairConfig): string {
  if (t.id === "catalogue") return "catalogue icon";
  if (t.id === "semantic_index") return "sticky-note icon";
  if (t.icon) return t.icon;
  const n = customTabsForAddon(cfg).findIndex((c) => c.id === t.id) + 1;
  return `#${n}`;
}

export const tabCommands: CommandDef[] = [
  {
    group: "tab",
    name: "list",
    summary: "List configured note tabs (defaults + custom tabs from config.json) with their toolbar icon or number",
    usage: "zp tab list [--json]",
    readOnly: true,
    examples: ["zp tab list", "zp tab list --json"],
    run: async ({ json, fields }) => {
      const configPath = resolveConfigPath();
      const cfg = loadConfig(configPath);
      emit(
        { configPath, notePrefix: cfg.notePrefix, tabs: cfg.tabs.map((t) => ({ ...t, button: buttonOf(t, cfg) })) },
        (d: D) => {
          const tabs = d.tabs as Array<TabConfig & { button: string }>;
          const lines = [`Configured Note Tabs (${tabs.length}) — config: ${d.configPath}`];
          for (const t of tabs) {
            const ragFlag = t.rag?.enabled === false ? "rag=off" : "rag=on";
            lines.push(`  ${t.id.padEnd(16)} "${t.label}"  button=${t.button}  tag=${t.tag}  [${ragFlag}]`);
            if (t.description) lines.push(`    ${t.description}`);
          }
          return lines.join("\n");
        },
        json,
        fields,
      );
    },
  },
  {
    group: "tab",
    name: "add",
    summary: "Add or update a custom note tab in config.json (for personalized agent workflows)",
    usage: 'zp tab add <ID> [--label "Label"] [--icon 🧪] [--description "..."] [--no-rag | --rag]',
    flags: [
      { name: "--label STR", description: "Display label in Zotero UI & note title (default: Title Case of ID)" },
      { name: "--tag STR", description: "Zotero tag (default: ZP-Tab:<id>)" },
      { name: "--title-template STR", description: "Default note title (default: '[ZP-Index] <Label>')" },
      { name: "--description STR", description: "Guidance for agents on what belongs in this tab" },
      { name: "--icon STR", description: 'Toolbar button glyph: one emoji or up to 3 characters. Default: the tab\'s number (1, 2, ...). "none" resets it' },
      { name: "--no-rag", description: "Disable RAG indexing for this tab" },
      { name: "--rag", description: "Re-enable RAG indexing for this tab" },
    ],
    examples: [
      'zp tab add experiments --label "Experiments" --description "Ablation tables, hyperparams & metrics"',
      'zp tab add critique --label "Critique" --description "Reviewer-style limitations and open questions"',
      'zp tab add scratch --label "Scratchpad" --no-rag',
      "zp tab add experiments --icon 🧪      # change only the icon of an existing tab",
      "zp tab add experiments --icon none    # back to a numbered button",
    ],
    run: async ({ zp, positional, flags, json, fields }) => {
      const id = positional[0] || flags.id;
      if (!id) {
        throw new CliError("missing_param", "Tab ID is required", 'Usage: zp tab add experiments --label "Experiments"', EXIT_CODES.USAGE);
      }
      let res: ReturnType<typeof addTab>;
      try {
        res = addTab({
          id,
          label: flags.label,
          tag: flags.tag,
          titleTemplate: flags["title-template"],
          description: flags.description,
          icon: flags.icon,
          // Only touch RAG when asked, so `tab add x --icon 🧪` never flips an existing tab's setting.
          ragEnabled: flags["no-rag"] === "true" ? false : flags.rag === "true" ? true : undefined,
        });
      } catch (e) {
        throw new CliError("invalid_param", e instanceof Error ? e.message : String(e), 'Tab ids are slugs (letters, digits, - _). --icon takes one emoji or up to 3 characters, or "none".', EXIT_CODES.USAGE);
      }
      const addon = await syncTabsToAddon(zp);
      const button = buttonOf(res.tab, loadConfig(res.configPath));
      emit(
        { ...res, button, addon },
        () => [
          `${res.created ? "Added" : "Updated"} tab "${res.tab.id}" (${res.tab.label}) → ${res.configPath}`,
          `  tag=${res.tab.tag}, title="${res.tab.titleTemplate}", rag=${res.tab.rag?.enabled ? "on" : "off"}, button=${button}`,
          addon === "synced" ? "  Toolbar updated in Zotero." : "  Zotero is not running — the button appears the next time you open the paper.",
        ].join("\n"),
        json,
        fields,
      );
    },
  },
  {
    group: "tab",
    name: "remove",
    summary: "Remove a custom tab from config.json (built-in defaults cannot be removed)",
    usage: "zp tab remove <ID>",
    examples: ["zp tab remove scratch"],
    run: async ({ zp, positional, flags, json, fields }) => {
      const id = positional[0] || flags.id;
      if (!id) {
        throw new CliError("missing_param", "Tab ID is required", "Usage: zp tab remove <id>", EXIT_CODES.USAGE);
      }
      try {
        const res = removeTab(id);
        const addon = await syncTabsToAddon(zp);
        emit(
          { ...res, addon },
          () => (res.removed ? `Removed tab "${res.id}" from ${res.configPath} (notes already written under it stay in Zotero)` : `Tab "${res.id}" was not in ${res.configPath}`),
          json,
          fields,
        );
      } catch (e) {
        throw new CliError("invalid_operation", e instanceof Error ? e.message : String(e), "Only custom tabs can be removed.", EXIT_CODES.USAGE);
      }
    },
  },
];
