/**
 * Collection & Library commands: headless listing & metadata search (no GUI selection needed).
 */

import type { CommandDef } from "../registry.js";
import {
  emit,
  intFlag,
  fmtCollection,
  fmtCollectionsList,
  fmtLibrarySearch,
  type D,
} from "../output.js";

export const libraryCommands: CommandDef[] = [
  {
    group: "collection",
    name: "list",
    summary: "List all Zotero collections with item counts and indexed status",
    usage: "zp collection list [--json[=fields]]",
    readOnly: true,
    examples: ["zp collection list", "zp collection list --json"],
    run: async ({ zp, json, fields }) => {
      emit(await zp.collections(), fmtCollectionsList, json, fields);
    },
  },
  {
    group: "collection",
    name: "view",
    summary: "List items in a collection (by key, or current sidebar/reader collection)",
    usage: "zp collection view [KEY] [--key K] [--source sidebar|reader] [--unindexed]",
    readOnly: true,
    flags: [
      { name: "--key K", description: "Collection key (from 'zp collection list')" },
      { name: "--source MODE", description: "'sidebar' or 'reader' when no key is given" },
      { name: "--unindexed", description: "Filter to papers without Zotero Pair notes" },
    ],
    examples: ["zp collection view", "zp collection view COLKEY --unindexed"],
    run: async ({ zp, positional, flags, json, fields }) => {
      const key = positional[0] || flags.key;
      const res = await zp.collection(key, flags.source as "sidebar" | "reader" | undefined);
      if (flags.unindexed === "true" && Array.isArray(res.items)) {
        const filtered = res.items.filter((i) => !i.hasIndex);
        emit({ ...res, itemCount: filtered.length, items: filtered }, fmtCollection, json, fields);
      } else {
        emit(res, fmtCollection, json, fields);
      }
    },
  },
  {
    group: "library",
    name: "search",
    summary: "Search all Zotero library items by title, author, abstract, or tag (no RAG needed)",
    usage: "zp library search [QUERY] [--query '...'] [--tag T] [--author A] [--limit N]",
    readOnly: true,
    flags: [
      { name: "--query STR", description: "Substring match across title, authors, abstract, tags" },
      { name: "--tag STR", description: "Filter by tag substring" },
      { name: "--author STR", description: "Filter by author/creator substring" },
      { name: "--limit N", description: "Max items to return (default: 20)" },
    ],
    examples: [
      'zp library search "Mamba"',
      'zp library search --tag "Agent-Summary" --limit 50',
      'zp library search --author "Gu" --json',
    ],
    run: async ({ zp, positional, flags, json, fields }) => {
      const query = flags.query || positional.join(" ");
      const limit = flags.limit ? intFlag(flags.limit, "limit") : 20;
      emit(
        await zp.librarySearch({ query: query || undefined, tag: flags.tag, author: flags.author, limit }),
        fmtLibrarySearch,
        json,
        fields,
      );
    },
  },
  {
    group: "library",
    name: "snapshot",
    summary: "Dump full library & active reader state",
    usage: "zp library snapshot [--max-items N] [--json]",
    readOnly: true,
    flags: [{ name: "--max-items N", description: "Max visible items to include (default: 20)" }],
    examples: ["zp library snapshot --max-items 10"],
    run: async ({ zp, flags, json, fields }) => {
      const maxItems = flags["max-items"] ? intFlag(flags["max-items"], "max-items") : 20;
      const data = await zp.snapshot(maxItems);
      emit(data, (d: D) => JSON.stringify(d, null, 2), json, fields);
    },
  },
];
