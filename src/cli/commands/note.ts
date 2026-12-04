/**
 * Note & annotation commands: read notes, Markdown-native note creation with Poka-yoke
 * validation (`--dry-run`), workflow completion, and highlights.
 */

import { readFileSync } from "node:fs";
import type { CommandContext, CommandDef } from "../registry.js";
import {
  CliError,
  EXIT_CODES,
  emit,
  intFlag,
  fmtReadNote,
  fmtOk,
  type D,
} from "../output.js";
import { markdownToZoteroHtml, validateNoteHtml, type NoteValidationIssue } from "../markdown.js";
import {
  enqueuePendingWrite,
  listPendingWrites,
  flushPendingWrites,
  type PendingNotePayload,
  type PendingWriteEntry,
} from "../../sdk/outbox.js";
import type { ZoteroPairClient } from "../../sdk/index.js";
import { loadConfig, resolveTab, inferTabFromNote } from "../../config.js";
import { syncTabsToAddon } from "../tabs-sync.js";

/** Outcome of the best-effort RAG step. `error` is set when indexing was skipped (the notes are saved either way). */
export interface RagIndexResult {
  indexed: boolean;
  chunks: number;
  error?: string;
}

function ragFailure(err: unknown): RagIndexResult {
  const msg = err instanceof Error ? err.message : String(err);
  return { indexed: false, chunks: 0, error: msg.split("\n")[0] };
}

/** One human-readable line for the RAG outcome, or null when RAG wasn't attempted. */
export function ragLine(rag: RagIndexResult | undefined, parentKey: string): string | null {
  if (!rag) return null;
  if (rag.indexed) return `RAG indexed: ${rag.chunks} chunks`;
  return `  ⚠ RAG indexing skipped: ${rag.error ?? "unknown error"} — notes were saved; fix it, then run: zp rag index ${parentKey}`;
}

function isConnectionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("ECONNREFUSED") || msg.includes("fetch failed") || msg.includes("HTTP 0");
}

/** Index queued offline notes directly into local ~/.zpdb RAG DB (no Zotero HTTP needed). */
async function indexOfflineNotesIntoRag(
  zp: ZoteroPairClient,
  payload: PendingNotePayload,
): Promise<RagIndexResult> {
  try {
    const { openRagDb, upsertPaper, indexNote } = await import("../../rag/index.js");
    const rag = openRagDb();
    try {
      const ov = await zp.overview(payload.parentKey).catch(() => null);
      if (ov && !ov.error) {
        upsertPaper(rag.db, {
          itemKey: payload.parentKey,
          title: ov.meta.title,
          creators: ov.meta.creators,
          date: ov.meta.date,
          doi: ov.meta.doi || undefined,
          abstract: ov.meta.abstract || undefined,
          tags: ov.meta.tags,
          totalPages: ov.totalPages,
        });
      }
      const cfg = loadConfig();
      let totalChunks = 0;
      for (let i = 0; i < payload.notes.length; i++) {
        const n = payload.notes[i];
        const titleMatch = n.html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
        const noteTitle = titleMatch ? titleMatch[1].trim() : `${payload.prefix} Note ${i + 1}`;
        const noteType = inferTabFromNote(noteTitle, n.extraTags || [], cfg);
        const tabCfg = resolveTab(noteType, cfg);
        if (tabCfg.rag?.enabled === false) continue;
        const chunksCreated = await indexNote(rag.db, {
          noteKey: `offline-${payload.parentKey}-${noteType}-${i}`,
          itemKey: payload.parentKey,
          noteType,
          noteTitle,
          version: 1,
          html: n.html,
        });
        totalChunks += chunksCreated;
      }
      return { indexed: true, chunks: totalChunks };
    } finally {
      rag.close();
    }
  } catch (err) {
    return ragFailure(err);
  }
}

async function readStdin(): Promise<string> {
  const chunks: string[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk.toString());
  return chunks.join("");
}

type NoteSpec = { html: string; extraTags?: string[] };

interface NotePayload {
  parentKey: string;
  prefix: string;
  tag: string;
  notes: NoteSpec[];
}

/** Flags that supply note content (at least one is required by `note create` / `note complete`). */
const CONTENT_FLAGS = ["catalogue-md", "semantic-md", "body-file", "tabs"] as const;

/** Build the notes payload from Markdown/HTML files: --tabs, --catalogue-md/--semantic-md, or --body-file. */
async function buildNotesPayload(
  flags: Record<string, string>,
  fallbackKey?: string,
): Promise<NotePayload> {
  const cfg = loadConfig();
  const prefix = flags.prefix || cfg.notePrefix;
  const tag = flags.tag || cfg.defaultTag;
  const parentKey = flags.key || fallbackKey || "";
  const notes: NoteSpec[] = [];

  // Multi-tab batch (--tabs experiments=exp.md,critique=crit.md)
  if (flags.tabs) {
    for (const pair of flags.tabs.split(",").map((s) => s.trim()).filter(Boolean)) {
      const eq = pair.indexOf("=");
      if (eq <= 0) {
        throw new CliError("invalid_param", `Invalid --tabs entry "${pair}"`, "Use format: --tabs id1=file1.md,id2=file2.md", EXIT_CODES.USAGE);
      }
      const tabCfg = resolveTab(pair.slice(0, eq).trim(), cfg);
      const md = readFileSync(pair.slice(eq + 1).trim(), "utf-8");
      notes.push({ html: markdownToZoteroHtml(md, tabCfg.titleTemplate), extraTags: [tabCfg.tag] });
    }
    return { parentKey, prefix, tag, notes };
  }

  // Cornell pair (--catalogue-md / --semantic-md)
  if (flags["catalogue-md"] || flags["semantic-md"]) {
    for (const [flag, tabId] of [["catalogue-md", "catalogue"], ["semantic-md", "semantic_index"]] as const) {
      if (!flags[flag]) continue;
      const tabCfg = resolveTab(tabId, cfg);
      const md = readFileSync(flags[flag], "utf-8");
      notes.push({ html: markdownToZoteroHtml(md, tabCfg.titleTemplate), extraTags: [tabCfg.tag] });
    }
    return { parentKey, prefix, tag, notes };
  }

  // Single Markdown/HTML body (--body-file PATH or `-` for stdin), with optional --tab <id>
  if (flags["body-file"]) {
    const raw = flags["body-file"] === "-" ? await readStdin() : readFileSync(flags["body-file"], "utf-8");
    const tabCfg = flags.tab ? resolveTab(flags.tab, cfg) : null;
    const title = flags.title || tabCfg?.titleTemplate;
    const html = markdownToZoteroHtml(raw, title);
    const extraTags = [
      ...(tabCfg ? [tabCfg.tag] : []),
      ...(flags["extra-tags"] ? flags["extra-tags"].split(",").map((s) => s.trim()).filter(Boolean) : []),
    ];
    return { parentKey, prefix, tag, notes: [{ html, extraTags: extraTags.length ? extraTags : undefined }] };
  }

  throw new CliError(
    "missing_input",
    "No note content provided",
    "Use --catalogue-md/--semantic-md, --tabs id=file,..., or --body-file <file>.",
    EXIT_CODES.USAGE,
  );
}

interface NoteValidation {
  index: number;
  isCatalogue: boolean;
  valid: boolean;
  linkCount: number;
  issues: NoteValidationIssue[];
}

/**
 * Resolve the active paper key + page count (best-effort; Zotero may be unreachable) and run
 * the Poka-yoke validator over every note in the payload.
 */
async function validatePayload(
  zp: ZoteroPairClient,
  payload: NotePayload,
): Promise<{ totalPages?: number; validations: NoteValidation[]; hasErrors: boolean; warnings: NoteValidationIssue[] }> {
  let totalPages: number | undefined;
  try {
    const ov = await zp.overview(payload.parentKey || undefined);
    if (!ov.error) {
      if (!payload.parentKey) payload.parentKey = ov.meta.key;
      totalPages = ov.totalPages;
    }
  } catch { /* Zotero may be unreachable during offline --dry-run */ }

  const validations = payload.notes.map((n, index): NoteValidation => {
    const isCatalogue = Boolean(n.extraTags?.includes("ZP-Catalogue")) || n.html.includes("Catalogue");
    return { index, isCatalogue, ...validateNoteHtml(n.html, { totalPages, isCatalogue }) };
  });
  const issues = validations.flatMap((v) => v.issues);
  return {
    totalPages,
    validations,
    hasErrors: validations.some((v) => !v.valid),
    warnings: issues.filter((i) => i.severity === "warning"),
  };
}

/** Print a dry-run report; exits with VALIDATION code if any note has errors. */
function emitDryRun(
  payload: NotePayload,
  v: Awaited<ReturnType<typeof validatePayload>>,
  json: boolean,
  fields: string[] | null,
): void {
  const report = {
    dryRun: true,
    valid: !v.hasErrors,
    parentKey: payload.parentKey || null,
    totalPages: v.totalPages ?? null,
    noteCount: payload.notes.length,
    validations: v.validations,
  };
  emit(
    report,
    (d: D) => {
      const lines = [`Dry-run validation: ${d.valid ? "PASS" : "FAIL"} (${d.noteCount} note(s), totalPages=${d.totalPages ?? "unknown"})`];
      for (const item of d.validations as NoteValidation[]) {
        lines.push(`  Note #${item.index + 1}: ${item.valid ? "OK" : "ERROR"} (${item.linkCount} jump links)`);
        for (const iss of item.issues) lines.push(`    [${iss.severity}] ${iss.rule}: ${iss.message}`);
      }
      return lines.join("\n");
    },
    json,
    fields,
  );
  if (v.hasErrors) process.exitCode = EXIT_CODES.VALIDATION;
}

/** Fail fast with a structured error when validation found blocking issues. */
function assertValid(v: Awaited<ReturnType<typeof validatePayload>>): void {
  if (!v.hasErrors) return;
  const errs = v.validations.flatMap((x) => x.issues.filter((i) => i.severity === "error").map((i) => i.message));
  throw new CliError(
    "validation_failed",
    errs.join("; "),
    "Fix the reported note issues (run with --dry-run to inspect all warnings/errors).",
    EXIT_CODES.VALIDATION,
  );
}

/**
 * Write notes into Zotero via the addon. If Zotero is unreachable, queue them in the
 * ~/.zpdb/pending-writes outbox (flushed later by `zp note sync`) instead of touching zotero.sqlite.
 */
async function persistNotes(
  zp: ZoteroPairClient,
  payload: NotePayload,
  meta: { skill?: string; message?: string },
): Promise<{ writeResult: D; queued: PendingWriteEntry | null }> {
  try {
    const writeResult = await zp.rawPost<D>("/ingest-write", payload as unknown as Record<string, unknown>);
    if (writeResult.error) {
      throw new CliError("write_failed", String(writeResult.error), "Check the parentKey and Zotero connection.");
    }
    await syncTabsToAddon(zp); // so the toolbar buttons for any new custom-tab note get the right number/icon
    return { writeResult, queued: null };
  } catch (err) {
    if (!isConnectionError(err)) throw err;
    const queued = enqueuePendingWrite({ parentKey: payload.parentKey, payload, skill: meta.skill, message: meta.message });
    return { writeResult: { ok: true, queued: true, outboxId: queued.id, filePath: queued.filePath }, queued };
  }
}

/** Index freshly written notes into the local RAG DB. Never throws — RAG is optional. */
async function indexWrittenNotes(
  zp: ZoteroPairClient,
  payload: NotePayload,
  queued: PendingWriteEntry | null,
): Promise<RagIndexResult> {
  if (queued) return indexOfflineNotesIntoRag(zp, payload);
  try {
    const { openRagDb, syncPaper } = await import("../../rag/index.js");
    const rag = openRagDb();
    try {
      const r = await syncPaper(rag.db, zp, payload.parentKey);
      return { indexed: true, chunks: r.chunksCreated };
    } finally {
      rag.close();
    }
  } catch (err) {
    return ragFailure(err);
  }
}

/** Shared front half of `note create` / `note complete`: build → validate → (dry-run) → require key. */
async function prepareWrite(ctx: CommandContext): Promise<{ payload: NotePayload; warnings: NoteValidationIssue[] } | null> {
  const { zp, positional, flags, json, fields } = ctx;
  const payload = await buildNotesPayload(flags, positional[0]);
  const v = await validatePayload(zp, payload);

  if (flags["dry-run"] === "true") {
    emitDryRun(payload, v, json, fields);
    return null;
  }
  assertValid(v);
  if (!payload.parentKey) {
    throw new CliError("missing_param", "Parent item key is required", "Pass --key <KEY> or open a paper in Zotero.", EXIT_CODES.USAGE);
  }
  return { payload, warnings: v.warnings };
}

function queuedLines(queued: PendingWriteEntry): string[] {
  return [`Queued offline for Zotero sync: ${queued.filePath}`, "  → Run 'zp note sync' when Zotero is open."];
}

const WRITE_FLAGS = [
  { name: "--key K", description: "Parent item key (default: active reader)" },
  { name: "--catalogue-md FILE", description: "Catalogue note (Markdown or HTML; auto-converted to Zotero HTML)" },
  { name: "--semantic-md FILE", description: "Semantic Index note (Markdown or HTML)" },
  { name: "--body-file FILE", description: "Single note Markdown/HTML file (use '-' for stdin)" },
  { name: "--tab ID", description: "Target tab ID from config.json (e.g. experiments, critique) for --body-file" },
  { name: "--tabs k=f,...", description: "Write multiple custom tabs at once (e.g. experiments=exp.md,code=code.md)" },
  { name: "--title STR", description: "Note title when using --body-file" },
  { name: "--prefix STR", description: "Note title prefix (default: notePrefix from config, '[ZP-Index]')" },
  { name: "--tag STR", description: "Tag attached to every note (default: defaultTag from config, 'Agent-Summary')" },
  { name: "--dry-run", description: "Validate links, page bounds & LaTeX without writing to Zotero" },
];

export const noteCommands: CommandDef[] = [
  {
    group: "note",
    name: "list",
    summary: "Read latest ZP-Index notes for a paper (--all for version history)",
    usage: "zp note list [KEY] [--key K] [--prefix '[ZP-Index]'] [--all]",
    readOnly: true,
    flags: [
      { name: "--key K", description: "Zotero item key (default: active reader)" },
      { name: "--prefix STR", description: "Note title prefix (default: '[ZP-Index]')" },
      { name: "--all", description: "Show all historical versions" },
    ],
    examples: ["zp note list", "zp note list ABC123 --all"],
    run: async ({ zp, positional, flags, json, fields }) => {
      const key = flags.key || positional[0];
      emit(await zp.readNote({ key, prefix: flags.prefix, all: flags.all === "true" }), fmtReadNote, json, fields);
    },
  },
  {
    group: "note",
    name: "create",
    summary: "Write notes from Markdown/HTML files with link/LaTeX validation (--dry-run supported)",
    usage: "zp note create [KEY] [--catalogue-md F --semantic-md F | --body-file F | --tabs id=F,...] [--dry-run] [--index]",
    flags: [
      ...WRITE_FLAGS,
      { name: "--extra-tags a,b", description: "Extra tags for --body-file notes" },
      { name: "--index", description: "Also sync paper into local RAG vector DB after writing" },
      { name: "--skill NAME", description: "Skill name recorded with queued offline writes" },
    ],
    examples: [
      "zp note create ABC123 --catalogue-md /tmp/cat.md --semantic-md /tmp/sem.md --dry-run",
      "zp note create ABC123 --catalogue-md /tmp/cat.md --semantic-md /tmp/sem.md --index",
      "zp note create --body-file /tmp/note.md --title 'Summary'",
    ],
    run: async (ctx) => {
      const prepared = await prepareWrite(ctx);
      if (!prepared) return;
      const { payload, warnings } = prepared;
      const { zp, flags, json, fields } = ctx;

      const { writeResult, queued } = await persistNotes(zp, payload, { skill: flags.skill });
      const rag = flags.index === "true" ? await indexWrittenNotes(zp, payload, queued) : undefined;

      emit(
        { ...writeResult, rag, warnings },
        (d: D) => {
          const lines = queued ? queuedLines(queued) : [fmtOk(d)];
          const rl = ragLine(rag, payload.parentKey);
          if (rl) lines.push(rl);
          for (const w of warnings) lines.push(`  ⚠ ${w.message}`);
          return lines.join("\n");
        },
        json,
        fields,
      );
    },
  },
  {
    group: "note",
    name: "complete",
    summary: "Workflow: validate + write notes + RAG index + toast + signal done in ONE call",
    usage: "zp note complete [KEY] [--catalogue-md F --semantic-md F | --body-file F | --tabs id=F,...] [--message '...']",
    flags: [
      ...WRITE_FLAGS,
      { name: "--message MSG", description: "Completion message for toast & done" },
      { name: "--no-toast", description: "Skip the Zotero toast (still signals done)" },
      { name: "--skill NAME", description: "Skill name reported on completion (default: zotero-pair-note)" },
    ],
    examples: [
      "zp note complete --catalogue-md /tmp/cat.md --semantic-md /tmp/sem.md --key ABC123",
      "zp note complete --tabs experiments=/tmp/exp.md --key ABC123 --message 'Added experiments tab'",
    ],
    run: async (ctx) => {
      const { zp, flags, json, fields } = ctx;
      if (!CONTENT_FLAGS.some((f) => flags[f])) {
        throw new CliError(
          "missing_param",
          "Provide --catalogue-md/--semantic-md, --tabs, or --body-file",
          "Usage: zp note complete --catalogue-md /tmp/cat.md --semantic-md /tmp/sem.md --key K",
          EXIT_CODES.USAGE,
        );
      }
      const prepared = await prepareWrite(ctx);
      if (!prepared) return;
      const { payload, warnings } = prepared;

      const skill = flags.skill || "zotero-pair-note";
      const msg = flags.message || `Ingestion complete for ${payload.parentKey}`;
      const { writeResult, queued } = await persistNotes(zp, payload, { skill, message: msg });
      const rag = await indexWrittenNotes(zp, payload, queued);

      if (!queued) {
        if (flags["no-toast"] !== "true") await zp.toast(msg, "Agent").catch(() => {});
        await zp.done(msg, skill).catch(() => {});
      }

      emit(
        { ok: true, queued: Boolean(queued), write: writeResult, rag, warnings, message: msg },
        () => {
          const lines = queued ? queuedLines(queued) : [fmtOk(writeResult)];
          const rl = ragLine(rag, payload.parentKey);
          if (rl) lines.push(rl);
          for (const w of warnings) lines.push(`  ⚠ ${w.message}`);
          lines.push(`Done: ${msg}`);
          return lines.join("\n");
        },
        json,
        fields,
      );
    },
  },
  {
    group: "note",
    name: "highlight",
    summary: "Add a highlight or annotation to the active paper",
    usage: "zp note highlight <TEXT> [--page N] [--comment '...'] [--color '#ffd400']",
    flags: [
      { name: "--text STR", description: "Highlighted text (or pass as positional arg)" },
      { name: "--page N", description: "1-indexed page number" },
      { name: "--comment STR", description: "Annotation comment" },
      { name: "--color HEX", description: "Highlight hex color (default: #ffd400)" },
      { name: "--type TYPE", description: "Annotation type (highlight | note)" },
    ],
    examples: ['zp note highlight "Key theorem" --page 4 --comment "Core bound"'],
    run: async ({ zp, positional, flags, json, fields }) => {
      const text = flags.text || positional.join(" ");
      if (!text) {
        throw new CliError("missing_param", "--text or positional text required", 'Usage: zp note highlight "text" --page 4', EXIT_CODES.USAGE);
      }
      emit(
        await zp.highlight(text, {
          page: flags.page ? intFlag(flags.page, "page") : undefined,
          comment: flags.comment,
          color: flags.color,
          type: flags.type,
        }),
        fmtOk,
        json,
        fields,
      );
    },
  },
  {
    group: "note",
    name: "sync",
    summary: "Flush queued offline notes (~/.zpdb/pending-writes/) into a running Zotero instance",
    usage: "zp note sync [--status | --dry-run] [--json]",
    flags: [
      { name: "--status", description: "Show pending offline writes without flushing" },
      { name: "--dry-run", description: "Alias for --status" },
    ],
    examples: ["zp note sync --status", "zp note sync"],
    run: async ({ zp, flags, json, fields }) => {
      if (flags.status === "true" || flags["dry-run"] === "true") {
        const pending = listPendingWrites();
        emit(
          { count: pending.length, pending: pending.map((p) => ({ id: p.id, parentKey: p.parentKey, createdAt: p.createdAt, notes: p.payload.notes.length })) },
          (d: D) => {
            const list = d.pending as Array<{ id: string; parentKey: string; createdAt: string; notes: number }>;
            if (!list.length) return "Outbox is empty (0 pending offline writes).";
            const lines = [`Pending offline writes (${list.length}):`];
            for (const item of list) lines.push(`  ${item.id}  key=${item.parentKey}  (${item.notes} note(s), ${item.createdAt})`);
            lines.push("Run 'zp note sync' while Zotero is running to flush.");
            return lines.join("\n");
          },
          json,
          fields,
        );
        return;
      }

      const report = await flushPendingWrites(zp);
      if (report.flushed.length > 0) await syncTabsToAddon(zp);
      emit(
        report,
        () => {
          if (report.total === 0) return "Outbox is empty — nothing to sync.";
          const lines = [`Synced ${report.flushed.length}/${report.total} queued write(s) to Zotero.`];
          for (const f of report.flushed) lines.push(`  ✓ ${f.parentKey}: created ${f.createdCount} note(s)`);
          for (const fail of report.failed) lines.push(`  ✗ ${fail.parentKey}: ${fail.error}`);
          return lines.join("\n");
        },
        json,
        fields,
      );
      if (report.failed.length > 0) process.exitCode = EXIT_CODES.RUNTIME;
    },
  },
];
