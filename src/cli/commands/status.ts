/**
 * Core commands: status, ping, tabs, doctor.
 */

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { CommandDef } from "../registry.js";
import { emit, fmtPing, fmtFocus, fmtTabs, type D } from "../output.js";
import { findZoteroDataDir, listPendingWrites } from "../../sdk/index.js";
import { ZPDB_DIR } from "../../rag/constants.js";

export const statusCommands: CommandDef[] = [
  {
    group: "",
    name: "ping",
    summary: "Check Zotero connection and addon version",
    usage: "zp ping [--json]",
    readOnly: true,
    examples: ["zp ping", "zp ping --json"],
    run: async ({ zp, json, fields }) => {
      emit(await zp.ping(), fmtPing, json, fields);
    },
  },
  {
    group: "",
    name: "status",
    summary: "Show active paper, page, selected text, and open tabs",
    usage: "zp status [--json[=fields]]",
    readOnly: true,
    examples: ["zp status", "zp status --json=itemKey,title,page"],
    run: async ({ zp, json, fields }) => {
      emit(await zp.focus(), fmtFocus, json, fields);
    },
  },
  {
    group: "",
    name: "tabs",
    summary: "List open reader tabs (#index, * = active)",
    usage: "zp tabs [--json]",
    readOnly: true,
    examples: ["zp tabs", "zp tabs --json"],
    run: async ({ zp, json, fields }) => {
      emit(await zp.focus(), fmtTabs, json, fields);
    },
  },
  {
    group: "",
    name: "doctor",
    summary: "Diagnose Zotero connection, pymupdf4llm, sqlite-vector, and RAG index",
    usage: "zp doctor [--json]",
    readOnly: true,
    examples: ["zp doctor", "zp doctor --json"],
    run: async ({ zp, json, fields }) => {
      const checks: Array<{ name: string; ok: boolean; detail: string; fix?: string }> = [];

      // 1. Zotero HTTP connection
      try {
        const p = await zp.ping();
        checks.push({
          name: "zotero",
          ok: Boolean(p.connected),
          detail: `Connected — plugin ${p.plugin} v${p.version}, Zotero ${p.zoteroVersion}`,
        });
      } catch (e) {
        checks.push({
          name: "zotero",
          ok: false,
          detail: `Not reachable at ${zp.bridge.baseUrl} (${e instanceof Error ? e.message : String(e)})`,
          fix: "Start Zotero with the Zotero Pair addon installed. If it is running, check that its local server is on (extensions.zotero.httpServer.enabled, the default) and not blocked by another program: see the docs Troubleshooting page.",
        });
      }

      // 1b. Offline SQLite fallback readiness
      const dataDir = findZoteroDataDir();
      checks.push(
        dataDir
          ? { name: "offline-db", ok: true, detail: `Read-only fallback ready (${join(dataDir, "zotero.sqlite")})` }
          : {
              name: "offline-db",
              ok: false,
              detail: "zotero.sqlite not found in ~/Zotero (offline read mode unavailable)",
              fix: "Set ZOTERO_DATA_DIR=/path/to/your/Zotero directory if stored elsewhere.",
            },
      );

      // 1c. Pending offline write outbox
      const pending = listPendingWrites();
      checks.push(
        pending.length === 0
          ? { name: "outbox", ok: true, detail: "0 pending offline writes" }
          : {
              name: "outbox",
              ok: false,
              detail: `${pending.length} offline note write(s) waiting to sync to Zotero`,
              fix: "Start Zotero and run: zp note sync",
            },
      );

      // 2. Python + pymupdf4llm (offline PDF extraction — full-paper text for RAG and `zp paper read`)
      const { resolvePython } = await import("../../extract/index.js");
      const py = await resolvePython();
      checks.push(
        py.hasModule
          ? { name: "pymupdf4llm", ok: true, detail: `Available (${py.bin})` }
          : {
              name: "pymupdf4llm",
              ok: false,
              detail: "Not installed — full-paper indexing and 'paper read' fall back to the live reader (only pages near the viewport)",
              fix: "Run: zp rag setup",
            },
      );

      // 3. ~/.zpdb directory + sqlite-vector extension (vector.{dylib,so,dll})
      const zpdbDir = ZPDB_DIR;
      const vecFiles = existsSync(zpdbDir)
        ? readdirSync(zpdbDir).filter((f) => /^vector\.(dylib|so|dll)$/.test(f))
        : [];
      checks.push(
        vecFiles.length > 0
          ? { name: "sqlite-vector", ok: true, detail: `Found ${vecFiles.join(", ")} in ${zpdbDir}` }
          : {
              name: "sqlite-vector",
              ok: false,
              detail: `No vector.{dylib,so,dll} in ${zpdbDir}`,
              fix: "Run: zp rag setup  (downloads sqliteai/sqlite-vector; not sqlite-vec)",
            },
      );

      // 4. RAG DB & embedding model
      try {
        const { openRagDb, getStats, getConfiguredModel } = await import("../../rag/index.js");
        const model = getConfiguredModel();
        const rag = openRagDb();
        try {
          const stats = getStats(rag.db);
          checks.push(
            stats.staleChunks > 0
              ? {
                  name: "rag",
                  ok: false,
                  detail: `${stats.chunks} chunks, ${stats.staleChunks} embedded with another model than ${model} (skipped by vector search)`,
                  fix: "Run: zp rag reindex",
                }
              : {
                  name: "rag",
                  ok: true,
                  detail: `${stats.papers} papers, ${stats.notes} sources, ${stats.chunks} chunks (model: ${model})`,
                },
          );
        } finally {
          rag.close();
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const outdated = msg.includes("outdated schema");
        checks.push({
          name: "rag",
          ok: false,
          detail: `RAG DB unavailable (${msg.split("\n")[0]})`,
          fix: outdated
            ? `Delete ${join(ZPDB_DIR, "rag.db")}, then re-index: zp rag index-collection`
            : "Run: zp rag setup  (installs sqlite-vector and verifies the pipeline)",
        });
      }

      const ok = checks.every((c) => c.ok);
      const report = { ok, checks };
      emit(
        report,
        (d: D) => {
          const list = d.checks as typeof checks;
          const lines = [`Zotero Pair Doctor: ${d.ok ? "ALL CHECKS PASSED" : "ISSUES FOUND"}`];
          for (const c of list) {
            const icon = c.ok ? "✓" : "✗";
            lines.push(`  ${icon} ${c.name.padEnd(14)} ${c.detail}`);
            if (!c.ok && c.fix) lines.push(`    → ${c.fix}`);
          }
          return lines.join("\n");
        },
        json,
        fields,
      );
    },
  },
];
