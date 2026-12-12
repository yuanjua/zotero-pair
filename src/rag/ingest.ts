/**
 * RAG ingestion — indexes Zotero notes and paper page text into the vector database.
 *
 * Two kinds of source, both stored as a `note_versions` row plus its `chunks`:
 *   - a note        → noteKey = Zotero note key,   source_type = its tab id (catalogue, semantic_index, …)
 *   - page text     → noteKey = "<itemKey>__pages", source_type = "page_text" (exact page_ref per chunk)
 *
 * Freshness: a source is re-indexed when its version, content hash (which includes CHUNK_PIPELINE_VERSION)
 * or embedding model changed. Re-indexing deletes the old chunks and inserts the new ones in one transaction.
 */

import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { CHUNK_PIPELINE_VERSION, chunkMarkdown, htmlToText } from "./chunker.js";
import { embedBatch, f32ToBlob, getConfiguredModel } from "./embed.js";
import { ensureVectorIndex } from "./db.js";

export interface NoteToIngest {
  noteKey: string;
  itemKey: string;
  /** Tab / source type identifier (e.g. "catalogue", "semantic_index", "experiments", "critique", "code"). */
  noteType: string;
  noteTitle: string;
  version: number;
  html: string;
  /** Optional lineage: which agent/model/prompt generated this note. */
  generator?: string;
  /** Optional lineage: hash of source extraction used to generate this note. */
  sourceHash?: string;
}

export interface PageToIngest {
  /** 1-indexed PDF page. */
  page: number;
  text: string;
}

export interface PaperMeta {
  itemKey: string;
  title: string;
  creators: string;
  date: string;
  doi?: string;
  abstract?: string;
  tags?: string[];
  totalPages?: number;
}

export const PAGE_TEXT_TYPE = "page_text";
export const pagesNoteKey = (itemKey: string): string => `${itemKey}__pages`;

const MIN_NOTE_CHARS = 50;
const MIN_PAGE_CHARS = 20;

function hashContent(content: string): string {
  return createHash("sha256").update(`${CHUNK_PIPELINE_VERSION}\n${content}`).digest("hex").slice(0, 16);
}

/** Join page texts the way they are hashed for change detection. */
function pagesDigest(pages: PageToIngest[]): string {
  return pages.map((p) => `${p.page}\n${p.text}`).join("\n\n");
}

/** Whether a source must be (re-)indexed: new, newer, changed content/pipeline, or embedded with another model. */
export function needsReindex(
  db: Database.Database,
  noteKey: string,
  version: number,
  content: string,
  model: string = getConfiguredModel(),
): boolean {
  const row = db
    .prepare("SELECT version, html_hash, embed_model FROM note_versions WHERE note_key = ?")
    .get(noteKey) as { version: number; html_hash: string; embed_model: string } | undefined;
  if (!row) return true;
  if (row.embed_model !== model) return true;
  if (version > row.version) return true;
  return hashContent(content) !== row.html_hash;
}

/** Upsert paper metadata. */
export function upsertPaper(db: Database.Database, meta: PaperMeta): void {
  db.prepare(`
    INSERT INTO papers (item_key, title, creators, date, doi, abstract, tags, total_pages)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(item_key) DO UPDATE SET
      title=excluded.title, creators=excluded.creators, date=excluded.date,
      doi=excluded.doi, abstract=excluded.abstract, tags=excluded.tags,
      total_pages=excluded.total_pages, indexed_at=datetime('now')
  `).run(
    meta.itemKey, meta.title, meta.creators, meta.date,
    meta.doi ?? null, meta.abstract ?? null,
    meta.tags ? JSON.stringify(meta.tags) : null,
    meta.totalPages ?? 0,
  );
}

interface PreparedChunk {
  heading: string | null;
  content: string;
  pageRef: string | null;
}

/** Text that gets embedded for a chunk: section heading + Cornell cue question (↳ …, the strongest signal) + content. */
export function embeddingText(c: PreparedChunk): string {
  const parts: string[] = [];
  if (c.heading) parts.push(c.heading);
  const cue = c.content.match(/↳\s*(.+?)(?:\n|$)/);
  if (cue) parts.push(cue[1].trim());
  parts.push(c.content);
  return parts.join(": ");
}

/** Embed `chunks` and replace everything stored for `src.noteKey` in one transaction. Returns the chunk count. */
async function storeSource(
  db: Database.Database,
  src: {
    noteKey: string; itemKey: string; noteType: string; noteTitle: string;
    version: number; hash: string; generator?: string; sourceHash?: string;
  },
  chunks: PreparedChunk[],
): Promise<number> {
  const embeddings = await embedBatch(chunks.map(embeddingText));
  const model = getConfiguredModel();

  db.transaction(() => {
    db.prepare("DELETE FROM chunks WHERE note_key = ?").run(src.noteKey);
    db.prepare(`
      INSERT INTO note_versions (note_key, item_key, note_type, note_title, version, html_hash, chunk_count, generator, source_hash, embed_model)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(note_key) DO UPDATE SET
        note_type=excluded.note_type, note_title=excluded.note_title,
        version=excluded.version, html_hash=excluded.html_hash,
        chunk_count=excluded.chunk_count, embed_model=excluded.embed_model, indexed_at=datetime('now'),
        generator=COALESCE(excluded.generator, note_versions.generator),
        source_hash=COALESCE(excluded.source_hash, note_versions.source_hash)
    `).run(
      src.noteKey, src.itemKey, src.noteType, src.noteTitle, src.version, src.hash,
      chunks.length, src.generator ?? null, src.sourceHash ?? null, model,
    );
    const insert = db.prepare(`
      INSERT INTO chunks (item_key, note_key, chunk_idx, heading, content, char_count, embedding, source_type, page_ref)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    chunks.forEach((c, i) => {
      insert.run(src.itemKey, src.noteKey, i, c.heading, c.content, c.content.length, f32ToBlob(embeddings[i]), src.noteType, c.pageRef);
    });
  })();

  ensureVectorIndex(db, true); // new vectors → rebuild the quantized copy
  return chunks.length;
}

/** Index a single note: HTML → text → chunk → embed → store. Returns the chunk count (0 = nothing indexable). */
export async function indexNote(db: Database.Database, note: NoteToIngest): Promise<number> {
  const text = htmlToText(note.html);
  const chunks = text.length < MIN_NOTE_CHARS ? [] : chunkMarkdown(text);
  if (chunks.length === 0) {
    // A note edited down to (almost) nothing must not leave its old chunks searchable.
    console.error(`[rag] skip ${note.noteKey}: too short (${text.length} chars)`);
    removeNote(db, note.noteKey);
    return 0;
  }
  console.error(`[rag] indexing ${note.noteKey} "${note.noteTitle}": ${chunks.length} chunks, ${text.length} chars`);
  const n = await storeSource(db, {
    noteKey: note.noteKey, itemKey: note.itemKey, noteType: note.noteType, noteTitle: note.noteTitle,
    version: note.version, hash: hashContent(note.html), generator: note.generator, sourceHash: note.sourceHash,
  }, chunks);
  console.error(`[rag] indexed ${n} chunks for ${note.noteKey}`);
  return n;
}

export interface PagesIndexResult {
  chunks: number;
  /** Pages that had indexable text. */
  pagesIndexed: number;
  /** True when nothing changed since the last index (no embedding work done). */
  unchanged: boolean;
}

/**
 * Index a paper's page text. Each page is chunked on its own, so every chunk carries its exact page number;
 * chunks without a heading inherit the last section heading seen on earlier pages.
 */
export async function indexPages(
  db: Database.Database,
  args: { itemKey: string; totalPages: number; pages: PageToIngest[] },
): Promise<PagesIndexResult> {
  const pages = args.pages
    .filter((p) => p.text.trim().length >= MIN_PAGE_CHARS)
    .sort((a, b) => a.page - b.page);
  const key = pagesNoteKey(args.itemKey);
  if (pages.length === 0) {
    removeNote(db, key);
    return { chunks: 0, pagesIndexed: 0, unchanged: false };
  }

  const digest = pagesDigest(pages);
  if (!needsReindex(db, key, args.totalPages, digest)) {
    const chunks = (db.prepare("SELECT chunk_count FROM note_versions WHERE note_key = ?").pluck().get(key) as number) ?? 0;
    return { chunks, pagesIndexed: pages.length, unchanged: true };
  }

  const prepared: PreparedChunk[] = [];
  let carry: string | null = null;
  for (const p of pages) {
    for (const c of chunkMarkdown(p.text)) {
      if (c.heading) carry = c.heading;
      prepared.push({ heading: c.heading ?? carry, content: c.content, pageRef: String(p.page) });
    }
  }
  console.error(`[rag] indexing page text ${args.itemKey}: ${pages.length}/${args.totalPages} pages → ${prepared.length} chunks`);
  const n = await storeSource(db, {
    noteKey: key, itemKey: args.itemKey, noteType: PAGE_TEXT_TYPE,
    noteTitle: `Full text (${pages.length}/${args.totalPages} pages)`,
    version: args.totalPages, hash: hashContent(digest),
  }, prepared);
  return { chunks: n, pagesIndexed: pages.length, unchanged: false };
}

/** Remove all chunks for a note (when the note is deleted or superseded in Zotero). */
export function removeNote(db: Database.Database, noteKey: string): void {
  db.prepare("DELETE FROM chunks WHERE note_key = ?").run(noteKey);
  db.prepare("DELETE FROM note_versions WHERE note_key = ?").run(noteKey);
}

/**
 * Drop every note-source of a paper that is not in `keepNoteKeys` (older versions, notes deleted in Zotero,
 * offline placeholders). The paper's page text is never touched. Returns the number of sources removed.
 */
export function removeStaleNotes(db: Database.Database, itemKey: string, keepNoteKeys: string[]): number {
  const keep = new Set([...keepNoteKeys, pagesNoteKey(itemKey)]);
  const rows = db.prepare("SELECT note_key FROM note_versions WHERE item_key = ?").all(itemKey) as Array<{ note_key: string }>;
  let removed = 0;
  for (const r of rows) {
    if (!keep.has(r.note_key)) { removeNote(db, r.note_key); removed++; }
  }
  return removed;
}

/** Remove all data for a paper. */
export function removePaper(db: Database.Database, itemKey: string): void {
  db.prepare("DELETE FROM chunks WHERE item_key = ?").run(itemKey);
  db.prepare("DELETE FROM note_versions WHERE item_key = ?").run(itemKey);
  db.prepare("DELETE FROM papers WHERE item_key = ?").run(itemKey);
}

export interface RagStats {
  papers: number;
  notes: number;
  chunks: number;
  totalChars: number;
  /** The embedding model new vectors are created with. */
  model: string;
  /** Chunks embedded with a different model — excluded from vector search until re-indexed. */
  staleChunks: number;
}

/** Get indexing stats. */
export function getStats(db: Database.Database): RagStats {
  const model = getConfiguredModel();
  const papers = db.prepare("SELECT COUNT(*) FROM papers").pluck().get() as number;
  const notes = db.prepare("SELECT COUNT(*) FROM note_versions").pluck().get() as number;
  const chunks = db.prepare("SELECT COUNT(*) FROM chunks").pluck().get() as number;
  const totalChars = (db.prepare("SELECT COALESCE(SUM(char_count), 0) FROM chunks").pluck().get() as number) || 0;
  const staleChunks = db.prepare(`
    SELECT COUNT(*) FROM chunks c JOIN note_versions nv ON nv.note_key = c.note_key WHERE nv.embed_model != ?
  `).pluck().get(model) as number;
  return { papers, notes, chunks, totalChars, model, staleChunks };
}

/** Get per-tab / per-source_type breakdown stats for scoped RAG visibility. */
export function getStatsByTab(db: Database.Database): Array<{
  tab: string;
  papers: number;
  notes: number;
  chunks: number;
  totalChars: number;
}> {
  return db.prepare(`
    SELECT
      source_type AS tab,
      COUNT(DISTINCT item_key) AS papers,
      COUNT(DISTINCT note_key) AS notes,
      COUNT(*) AS chunks,
      COALESCE(SUM(char_count), 0) AS totalChars
    FROM chunks
    GROUP BY source_type
    ORDER BY chunks DESC
  `).all() as Array<{ tab: string; papers: number; notes: number; chunks: number; totalChars: number }>;
}
