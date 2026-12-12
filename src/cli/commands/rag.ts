/**
 * RAG commands: local hybrid semantic + BM25 search over indexed notes (~/.zpdb).
 */

import type { CommandDef } from "../registry.js";
import { CliError, EXIT_CODES, emit, intFlag, type D } from "../output.js";
import type { SyncResult } from "../../rag/sync.js";

/** One human-readable report for a batch of sync results; sets a non-zero exit code if any source failed. */
function syncReport(results: SyncResult[]): string {
  const sum = (f: (r: SyncResult) => number) => results.reduce((a, r) => a + f(r), 0);
  const lines = [
    `Synced ${results.length} paper(s): ${sum((r) => r.notesIndexed)} source(s) indexed, ${sum((r) => r.chunksCreated)} chunks, ` +
      `${sum((r) => r.skipped)} unchanged` + (sum((r) => r.removed) ? `, ${sum((r) => r.removed)} superseded removed` : ""),
  ];
  for (const r of results) {
    for (const w of r.warnings) lines.push(`  ⚠ ${r.paper}: ${w}`);
    for (const e of r.errors) lines.push(`  ✗ ${r.paper}: ${e}`);
  }
  if (results.some((r) => r.errors.length)) process.exitCode = EXIT_CODES.RUNTIME;
  return lines.join("\n");
}

export const ragCommands: CommandDef[] = [
  {
    group: "rag",
    name: "search",
    summary: "Hybrid semantic + BM25 search across indexed papers (filterable by --paper and --tab)",
    usage: "zp rag search <QUERY> [--paper KEY] [--tab t1,t2] [--mode hybrid|vector|fts] [--limit N]",
    readOnly: true,
    flags: [
      { name: "--query STR", description: "Search query (or pass as positional arg)" },
      { name: "--paper KEY", description: "Restrict search to a single paper (Zotero item key)" },
      { name: "--tab ID[,ID...]", description: "Restrict search to specific note tab(s) (e.g. experiments,semantic_index)" },
      { name: "--mode MODE", description: "hybrid (default) | vector | fts" },
      { name: "--limit N", description: "Max results (default: 10)" },
    ],
    examples: [
      'zp rag search "selective state space hardware scan"',
      'zp rag search "BraTS ablation" --tab experiments',
      'zp rag search "Theorem 1" --paper ABC123 --mode fts',
    ],
    run: async ({ positional, flags, json, fields }) => {
      const query = flags.query || positional.join(" ");
      if (!query) {
        throw new CliError("missing_param", "Search query is required", 'Usage: zp rag search "your query"', EXIT_CODES.USAGE);
      }
      const { openRagDb, search: ragSearch } = await import("../../rag/index.js");
      const rag = openRagDb();
      try {
        const mode = (flags.mode as "vector" | "fts" | "hybrid") || "hybrid";
        const limit = flags.limit ? intFlag(flags.limit, "limit") : 10;
        const itemKeys = flags.paper ? [flags.paper] : undefined;
        const sourceTypes = flags.tab ? flags.tab.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) : undefined;
        const results = await ragSearch(rag.db, query, { mode, limit, itemKeys, sourceTypes });
        emit(
          results,
          () => {
            if (!results.length) return "No results.";
            const lines: string[] = [];
            for (const r of results) {
              const paper = r.paperTitle ? ` [${r.paperTitle}]` : "";
              const heading = r.heading ? ` § ${r.heading}` : "";
              const page = r.pageRef ? ` p.${r.pageRef}` : "";
              lines.push(`\n--- ${r.sourceType}${paper}${heading}${page} (score: ${r.score.toFixed(3)}, ${r.method}) ---`);
              lines.push(r.content.substring(0, 300) + (r.content.length > 300 ? "..." : ""));
            }
            return lines.join("\n").trimStart();
          },
          json,
          fields,
        );
      } finally {
        rag.close();
      }
    },
  },
  {
    group: "rag",
    name: "index",
    summary: "Index one paper (ZP notes + full text) or a batch (--keys K1,K2) into the local vector DB",
    usage: "zp rag index [KEY] [--key K | --keys K1,K2,...] [--notes-only]",
    flags: [
      { name: "--key K", description: "Single Zotero item key (default: active reader)" },
      { name: "--keys K1,K2", description: "Batch-index multiple keys in one process (reuses loaded model)" },
      { name: "--notes-only", description: "Skip the PDF full text (fast: only the ZP notes)" },
    ],
    examples: ["zp rag index", "zp rag index ABC123", "zp rag index --keys ABC123,DEF456", "zp rag index ABC123 --notes-only"],
    run: async ({ zp, positional, flags, json, fields }) => {
      const { openRagDb, syncPaperAll, syncPapersBatch } = await import("../../rag/index.js");
      const pages = flags["notes-only"] !== "true";
      const rag = openRagDb();
      try {
        const results = flags.keys
          ? await syncPapersBatch(rag.db, zp, flags.keys.split(",").map((s) => s.trim()).filter(Boolean), { pages })
          : [await syncPaperAll(rag.db, zp, flags.key || positional[0] || (await zp.overview()).meta.key, { pages })];
        emit(results, () => syncReport(results), json, fields);
      } finally {
        rag.close();
      }
    },
  },
  {
    group: "rag",
    name: "index-collection",
    summary: "Index every paper in a collection (ZP notes + full text) into the local vector DB",
    usage: "zp rag index-collection [KEY] [--key K]",
    flags: [{ name: "--key K", description: "Collection key (default: sidebar/reader collection)" }],
    examples: ["zp rag index-collection", "zp rag index-collection COLKEY"],
    run: async ({ zp, positional, flags, json, fields }) => {
      const { openRagDb, syncCollectionFull } = await import("../../rag/index.js");
      const rag = openRagDb();
      try {
        const results = await syncCollectionFull(rag.db, zp, flags.key || positional[0]);
        emit(results, () => syncReport(results), json, fields);
      } finally {
        rag.close();
      }
    },
  },
  {
    group: "rag",
    name: "reindex",
    summary: "Re-embed everything already in the index (after 'zp rag set-model' or an upgrade)",
    usage: "zp rag reindex",
    examples: ["zp rag set-model Xenova/multilingual-e5-small && zp rag reindex"],
    run: async ({ zp, json, fields }) => {
      const { openRagDb, reindexAll } = await import("../../rag/index.js");
      const rag = openRagDb();
      try {
        const results = await reindexAll(rag.db, zp);
        emit(results, () => syncReport(results), json, fields);
      } finally {
        rag.close();
      }
    },
  },
  {
    group: "rag",
    name: "locate",
    summary: "Semantic search + auto-navigate Zotero reader to the best matching page",
    usage: "zp rag locate <QUERY> [--mode hybrid|vector|fts]",
    examples: ['zp rag locate "discretization formula continuous to discrete"'],
    run: async ({ zp, positional, flags, json, fields }) => {
      const query = flags.query || positional.join(" ");
      if (!query) {
        throw new CliError("missing_param", "Query is required", 'Usage: zp rag locate "query"', EXIT_CODES.USAGE);
      }
      const { openRagDb, search: ragSearch } = await import("../../rag/index.js");
      const rag = openRagDb();
      try {
        const mode = (flags.mode as "vector" | "fts" | "hybrid") || "hybrid";
        const sourceTypes = flags.tab ? flags.tab.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) : undefined;
        const results = await ragSearch(rag.db, query, { mode, limit: 3, sourceTypes });
        if (!results.length) {
          emit({ found: false }, () => "No results.", json, fields);
          return;
        }

        const top = results[0];
        const out: D = {
          found: true,
          paper: top.paperTitle,
          itemKey: top.itemKey,
          page: top.pageRef,
          heading: top.heading,
          score: top.score,
          snippet: top.content.substring(0, 200),
          navigated: false,
        };

        try {
          const focusData = await zp.focus();
          const tabs = (focusData as unknown as D).openTabs as Array<{ index: number; itemKey?: string }> | undefined;
          const tab = tabs?.find((t) => t.itemKey === top.itemKey);
          if (tab) {
            await zp.openTab(tab.index);
            if (top.pageRef) {
              const p = parseInt(top.pageRef, 10);
              await zp.jumpTo(p);
              out.navigated = true;
              out.navigatedToPage = p;
            }
          }
        } catch { /* navigation is best-effort */ }

        emit(
          out,
          () => [
            `Found: "${top.paperTitle}" p.${top.pageRef || "?"} (score: ${top.score.toFixed(3)})`,
            `  ${top.heading || "(no heading)"}: ${top.content.substring(0, 150)}...`,
            out.navigated ? `  ✓ Navigated to page ${top.pageRef}` : "  ⚠ Could not navigate (paper not open)",
          ].join("\n"),
          json,
          fields,
        );
      } finally {
        rag.close();
      }
    },
  },
  {
    group: "rag",
    name: "stats",
    summary: "Show RAG index statistics (use --by-tab for per-tab breakdown)",
    usage: "zp rag stats [--by-tab] [--json]",
    readOnly: true,
    flags: [{ name: "--by-tab", description: "Break down chunks, notes & chars per note tab" }],
    examples: ["zp rag stats", "zp rag stats --by-tab"],
    run: async ({ flags, json, fields }) => {
      const { openRagDb, getStats, getStatsByTab } = await import("../../rag/index.js");
      const rag = openRagDb();
      try {
        const stats = getStats(rag.db);
        const byTab = flags["by-tab"] === "true" ? getStatsByTab(rag.db) : undefined;
        const payload = byTab ? { ...stats, byTab } : stats;
        emit(
          payload,
          () => {
            const lines = [
              `RAG Index: ${stats.papers} papers, ${stats.notes} sources, ${stats.chunks} chunks, ${(stats.totalChars / 1000).toFixed(0)}K chars (model: ${stats.model})`,
            ];
            if (stats.staleChunks > 0) {
              lines.push(`  ⚠ ${stats.staleChunks} chunks were embedded with another model and are skipped by vector search — run: zp rag reindex`);
            }
            if (byTab) {
              for (const row of byTab) {
                lines.push(`  [${row.tab}] ${row.papers} papers, ${row.notes} notes, ${row.chunks} chunks (${(row.totalChars / 1000).toFixed(1)}K chars)`);
              }
            }
            return lines.join("\n");
          },
          json,
          fields,
        );
      } finally {
        rag.close();
      }
    },
  },
  {
    group: "rag",
    name: "prune",
    summary: "Remove stale / deleted papers from the local RAG index",
    usage: "zp rag prune [--json]",
    examples: ["zp rag prune"],
    run: async ({ zp, json, fields }) => {
      const { openRagDb, pruneStale } = await import("../../rag/index.js");
      const rag = openRagDb();
      try {
        const pruned = await pruneStale(rag.db, zp);
        emit({ prunedCount: pruned.length, pruned }, () => `Pruned ${pruned.length} stale paper(s)`, json, fields);
      } finally {
        rag.close();
      }
    },
  },
  {
    group: "rag",
    name: "setup",
    summary: "One-command RAG install: sqlite-vector, pymupdf4llm (private venv), embedding model, self-test",
    usage: "zp rag setup [--model ID] [--no-python] [--force]",
    flags: [
      { name: "--model ID", description: "Embedding model to use (saved as your default; see 'zp rag models')" },
      { name: "--no-python", description: "Skip the pymupdf4llm environment (full text then comes from the live reader only)" },
      { name: "--force", description: "Re-download the sqlite-vector extension" },
    ],
    examples: ["zp rag setup", "zp rag setup --model Xenova/multilingual-e5-small", "zp rag setup --no-python"],
    run: async ({ flags, json, fields }) => {
      const { SUPPORTED_MODELS, setConfiguredModel, getConfiguredModel } = await import("../../rag/index.js");
      const { runSetup } = await import("../../rag/setup.js");
      if (flags.model) {
        if (!SUPPORTED_MODELS[flags.model]) {
          throw new CliError("invalid_model", `Unknown model: ${flags.model}`, `Supported models: ${Object.keys(SUPPORTED_MODELS).join(", ")}`, EXIT_CODES.USAGE);
        }
        setConfiguredModel(flags.model);
      }
      const steps = await runSetup({ skipPython: flags["no-python"] === "true", force: flags.force === "true" });
      const ok = steps.every((s) => s.ok || !s.required);
      if (!ok) process.exitCode = EXIT_CODES.MISSING_DEP;
      emit(
        { ok, model: getConfiguredModel(), steps },
        () => {
          const lines = [`RAG setup: ${ok ? "READY" : "INCOMPLETE"} (model: ${getConfiguredModel()})`];
          for (const s of steps) {
            lines.push(`  ${s.ok ? (s.skipped ? "·" : "✓") : s.required ? "✗" : "!"} ${s.name.padEnd(16)} ${s.detail}`);
            if (!s.ok && s.fix) lines.push(`    → ${s.fix}`);
          }
          if (ok) lines.push("", "Next: zp rag index-collection   (or ask your agent to index a paper)");
          return lines.join("\n");
        },
        json,
        fields,
      );
    },
  },
  {
    group: "rag",
    name: "models",
    summary: "List available HuggingFace embedding models",
    usage: "zp rag models [--json]",
    readOnly: true,
    examples: ["zp rag models"],
    run: async ({ json, fields }) => {
      const { SUPPORTED_MODELS, getConfiguredModel } = await import("../../rag/index.js");
      const current = getConfiguredModel();
      emit(
        { current, models: SUPPORTED_MODELS },
        () => {
          const lines = ["Available embedding models:\n"];
          for (const [id, info] of Object.entries(SUPPORTED_MODELS)) {
            const marker = id === current ? " ← active" : "";
            lines.push(`  ${id}${marker}`);
            lines.push(`    dim: ${info.dim} | download: ~${info.sizeMB} MB | languages: ${info.languages}\n`);
          }
          return lines.join("\n").trimEnd();
        },
        json,
        fields,
      );
    },
  },
  {
    group: "rag",
    name: "set-model",
    summary: "Switch embedding model (requires re-index)",
    usage: "zp rag set-model <MODEL_ID>",
    examples: ["zp rag set-model Xenova/multilingual-e5-small"],
    run: async ({ positional, flags, json, fields }) => {
      const modelId = positional[0] || flags.model;
      const { SUPPORTED_MODELS, setConfiguredModel, getConfiguredModel, getStats, openRagDb } = await import("../../rag/index.js");
      if (!modelId) {
        throw new CliError("missing_param", "MODEL_ID is required", "Run 'zp rag models' to list available models.", EXIT_CODES.USAGE);
      }
      if (!SUPPORTED_MODELS[modelId]) {
        throw new CliError(
          "invalid_model",
          `Unknown model: ${modelId}`,
          `Supported models: ${Object.keys(SUPPORTED_MODELS).join(", ")}`,
          EXIT_CODES.USAGE,
        );
      }
      const old = getConfiguredModel();
      const configPath = setConfiguredModel(modelId);
      let staleChunks = 0;
      try {
        const rag = openRagDb();
        staleChunks = getStats(rag.db).staleChunks; // measured against the NEW model
        rag.close();
      } catch { /* DB may not exist yet */ }
      emit(
        { old, current: modelId, configPath, staleChunks, needsReindex: staleChunks > 0 },
        () => {
          const lines = [`Model changed: ${old} → ${modelId}  (saved to ${configPath})`];
          if (staleChunks > 0) {
            lines.push(`\n⚠ ${staleChunks} existing chunks were embedded with the previous model; vector search skips them until re-embedded.`);
            lines.push("  Re-embed everything: zp rag reindex");
          }
          return lines.join("\n");
        },
        json,
        fields,
      );
    },
  },
];
