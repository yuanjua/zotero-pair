/**
 * Sync engine — bridges Zotero (notes + PDF text) → RAG database.
 *
 *   syncPaper(key)          notes of one paper (latest version of each note only)
 *   syncPaperPages(key)     the paper's full text, page by page (offline extraction → live fallback)
 *   syncPaperAll(key)       both
 *   syncPapersBatch(keys)   several papers in one process (reuses the loaded model)
 *   syncCollectionFull(key) every paper of a collection: notes + page text
 *   reindexAll()            re-index everything already in the DB (after `set-model` or a pipeline upgrade)
 *   pruneStale()            drop papers that no longer exist in Zotero
 *
 * Change detection lives in ingest.needsReindex (version / content hash / pipeline version / embedding model),
 * so every sync is incremental.
 */

import type { ZoteroPairClient } from "../sdk/index.js";
import type { ReadNoteEntry } from "../sdk/types.js";
import type Database from "better-sqlite3";
import {
  needsReindex, indexNote, indexPages, upsertPaper, removePaper, removeStaleNotes, pagesNoteKey,
  type NoteToIngest, type PaperMeta,
} from "./ingest.js";
import { loadConfig, inferTabFromNote, resolveTab, type ZoteroPairConfig } from "../config.js";
import { cleanPageText, readPaperPages } from "../extract/pages.js";

export interface SyncResult {
  paper: string;
  itemKey: string;
  notesChecked: number;
  notesIndexed: number;
  chunksCreated: number;
  skipped: number;
  /** Indexed sources removed because they were superseded by a newer note version or deleted in Zotero. */
  removed: number;
  /** Non-fatal problems (e.g. page text only partly readable). */
  warnings: string[];
  errors: string[];
}

function emptyResult(paper: string, itemKey: string): SyncResult {
  return { paper, itemKey, notesChecked: 0, notesIndexed: 0, chunksCreated: 0, skipped: 0, removed: 0, warnings: [], errors: [] };
}

function metaOf(overview: Awaited<ReturnType<ZoteroPairClient["overview"]>>): PaperMeta {
  return {
    itemKey: overview.meta.key,
    title: overview.meta.title,
    creators: overview.meta.creators,
    date: overview.meta.date,
    doi: overview.meta.doi || undefined,
    abstract: overview.meta.abstract || undefined,
    tags: overview.meta.tags,
    totalPages: overview.totalPages,
  };
}

/**
 * Keep only the newest version of each note. Zotero Pair stores a new note per version
 * ("[ZP-Index] Catalogue v1", "… v2"), so indexing them all would return outdated duplicates.
 * Notes are the same "family" when they share a tab and base title.
 */
export function selectLatestNotes<T extends Pick<ReadNoteEntry, "title" | "baseTitle" | "version" | "tags">>(
  notes: T[],
  cfg: ZoteroPairConfig,
): T[] {
  const best = new Map<string, T>();
  for (const n of notes) {
    const family = `${inferTabFromNote(n.title, n.tags || [], cfg)}|${(n.baseTitle || n.title).toLowerCase()}`;
    const cur = best.get(family);
    if (!cur || n.version >= cur.version) best.set(family, n);
  }
  const winners = new Set(best.values());
  return notes.filter((n) => winners.has(n));
}

/** Sync the notes of one paper (latest versions only; superseded/deleted ones are removed from the index). */
export async function syncPaper(db: Database.Database, zp: ZoteroPairClient, itemKey?: string): Promise<SyncResult> {
  const overview = await zp.overview(itemKey);
  if (overview.error) throw new Error(overview.error);
  const key = overview.meta.key;
  const result = emptyResult(overview.meta.title, key);
  upsertPaper(db, metaOf(overview));

  const cfg = loadConfig();
  const all = (await zp.readNote({ key, all: true })).notes;
  const latest = selectLatestNotes(all, cfg);
  const keep: string[] = [];

  for (const note of latest) {
    result.notesChecked++;
    const noteType = inferTabFromNote(note.title, note.tags || [], cfg);
    if (resolveTab(noteType, cfg).rag?.enabled === false) { result.skipped++; continue; }
    keep.push(note.key);
    if (!needsReindex(db, note.key, note.version, note.html)) { result.skipped++; continue; }
    try {
      const toIngest: NoteToIngest = {
        noteKey: note.key, itemKey: key, noteType, noteTitle: note.title, version: note.version, html: note.html,
      };
      result.chunksCreated += await indexNote(db, toIngest);
      result.notesIndexed++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`${note.key}: ${msg}`);
      console.error(`[sync] error indexing ${note.key}: ${msg}`);
    }
  }

  // A failed index attempt keeps the note's previous chunks; only vanished/superseded sources are dropped.
  result.removed = removeStaleNotes(db, key, keep);
  console.error(
    `[sync] ${overview.meta.title}: ${result.notesIndexed}/${result.notesChecked} notes indexed, ` +
    `${result.chunksCreated} chunks${result.removed ? `, ${result.removed} superseded removed` : ""}`,
  );
  return result;
}

/** Index a paper's full text page by page (exact page refs). Offline extraction first; live reader as fallback. */
export async function syncPaperPages(db: Database.Database, zp: ZoteroPairClient, itemKey: string): Promise<SyncResult> {
  const overview = await zp.overview(itemKey);
  if (overview.error) throw new Error(overview.error);
  const key = overview.meta.key;
  const result = emptyResult(overview.meta.title, key);
  result.notesChecked = 1;
  upsertPaper(db, metaOf(overview));

  let paper;
  try {
    paper = await readPaperPages(zp, key);
  } catch (err) {
    const msg = err instanceof Error ? err.message.split("\n")[0] : String(err);
    result.errors.push(
      `could not read page text: ${msg}. Install offline extraction with 'zp rag setup', or open the paper in Zotero.`,
    );
    return result;
  }

  if (paper.method === "live" && paper.missing.length) {
    result.warnings.push(
      `only ${paper.totalPages - paper.missing.length}/${paper.totalPages} pages readable ` +
      `(the live reader keeps just the pages near the viewport) — run 'zp rag setup' for offline extraction`,
    );
  }

  try {
    const r = await indexPages(db, {
      itemKey: key,
      totalPages: paper.totalPages,
      pages: paper.pages.map((p) => ({ page: p.page, text: cleanPageText(p.text) })),
    });
    if (r.unchanged) result.skipped = 1;
    else { result.notesIndexed = 1; result.chunksCreated = r.chunks; }
  } catch (err) {
    result.errors.push(err instanceof Error ? err.message : String(err));
  }
  return result;
}

/** Notes + page text for one paper (page text is skipped with `pages: false`). */
export async function syncPaperAll(
  db: Database.Database, zp: ZoteroPairClient, itemKey: string, opts: { pages?: boolean } = {},
): Promise<SyncResult> {
  const notes = await syncPaper(db, zp, itemKey);
  if (opts.pages === false) return notes;
  const pages = await syncPaperPages(db, zp, itemKey);
  return {
    ...notes,
    notesChecked: notes.notesChecked + pages.notesChecked,
    notesIndexed: notes.notesIndexed + pages.notesIndexed,
    chunksCreated: notes.chunksCreated + pages.chunksCreated,
    skipped: notes.skipped + pages.skipped,
    removed: notes.removed + pages.removed,
    warnings: [...notes.warnings, ...pages.warnings],
    errors: [...notes.errors, ...pages.errors],
  };
}

function failure(label: string, key: string, err: unknown): SyncResult {
  const r = emptyResult(label, key);
  r.errors.push(err instanceof Error ? err.message : String(err));
  return r;
}

/** Batch-sync papers in one process (single DB connection, embedding model loaded once). */
export async function syncPapersBatch(
  db: Database.Database, zp: ZoteroPairClient, itemKeys: string[], opts: { pages?: boolean } = {},
): Promise<SyncResult[]> {
  const results: SyncResult[] = [];
  for (let i = 0; i < itemKeys.length; i++) {
    const key = itemKeys[i];
    console.error(`[sync] (${i + 1}/${itemKeys.length}) ${key}...`);
    try {
      results.push(await syncPaperAll(db, zp, key, opts));
    } catch (err) {
      results.push(failure(key, key, err));
    }
  }
  return results;
}

/** Sync every paper in a collection: notes + page text. */
export async function syncCollectionFull(db: Database.Database, zp: ZoteroPairClient, collectionKey?: string): Promise<SyncResult[]> {
  const col = await zp.collection(collectionKey);
  if (col.error) throw new Error(col.error);
  console.error(`[sync] full-indexing collection "${col.collectionName}": ${col.items.length} items`);
  const results: SyncResult[] = [];
  for (let i = 0; i < col.items.length; i++) {
    const item = col.items[i];
    console.error(`[sync] (${i + 1}/${col.items.length}) ${item.title.slice(0, 70)}`);
    try {
      results.push(await syncPaperAll(db, zp, item.key));
    } catch (err) {
      console.error(`[sync] failed ${item.key}: ${err}`);
      results.push(failure(item.title, item.key, err));
    }
  }
  return results;
}

/**
 * Re-index everything already in the DB: re-embeds sources whose model/pipeline/content changed
 * (typically after `zp rag set-model`). Page text is re-indexed only for papers that had it.
 */
export async function reindexAll(db: Database.Database, zp: ZoteroPairClient): Promise<SyncResult[]> {
  const rows = db.prepare("SELECT item_key FROM papers ORDER BY item_key").all() as Array<{ item_key: string }>;
  const withPages = new Set(
    (db.prepare("SELECT item_key FROM note_versions WHERE note_key LIKE '%\\_\\_pages' ESCAPE '\\'").all() as Array<{ item_key: string }>)
      .map((r) => r.item_key),
  );
  const results: SyncResult[] = [];
  for (let i = 0; i < rows.length; i++) {
    const key = rows[i].item_key;
    console.error(`[reindex] (${i + 1}/${rows.length}) ${key}`);
    try {
      results.push(await syncPaperAll(db, zp, key, { pages: withPages.has(key) }));
    } catch (err) {
      results.push(failure(key, key, err));
    }
  }
  return results;
}

/** True when an error from Zotero means the item is gone (as opposed to Zotero being unreachable, etc.). */
export function isItemGone(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /item not found/i.test(msg);
}

/**
 * Remove papers whose Zotero item no longer exists. Conservative on purpose: if Zotero cannot be reached,
 * or answers with anything other than "Item not found", nothing is removed (a closed Zotero must never wipe the index).
 */
export async function pruneStale(db: Database.Database, zp: ZoteroPairClient): Promise<string[]> {
  await zp.ping(); // throws if Zotero is not running → refuse to prune
  const papers = db.prepare("SELECT item_key FROM papers").all() as Array<{ item_key: string }>;
  const pruned: string[] = [];
  for (const { item_key } of papers) {
    try {
      await zp.readNote({ key: item_key });
    } catch (err) {
      if (!isItemGone(err)) throw new Error(`prune aborted at ${item_key}: ${err instanceof Error ? err.message : err}`);
      console.error(`[sync] pruning deleted paper ${item_key}`);
      removePaper(db, item_key);
      pruned.push(item_key);
    }
  }
  return pruned;
}

export { pagesNoteKey };
