/**
 * RAG database — sqlite-vector powered semantic search for Zotero notes.
 *
 * Schema:
 *   papers         — one row per Zotero item (keyed by itemKey)
 *   note_versions  — one row per indexed source (a note, or the paper's page text): the version and
 *                    content hash last indexed, and the embedding model that produced its vectors
 *   chunks         — markdown-split text chunks with embeddings
 *
 * Freshness:
 *   A source is re-indexed (old chunks deleted, new ones inserted, atomically) when its version,
 *   content hash, chunking pipeline version or embedding model changed. Vector search only
 *   considers chunks embedded with the *current* model, so switching models can never mix
 *   incompatible vectors — stale chunks simply wait to be re-embedded (`zp rag reindex`).
 *
 * Schema policy:
 *   The DB is a rebuildable cache (Zotero is the source of truth), so there are no
 *   in-place migrations. `SCHEMA_VERSION` is stored in `PRAGMA user_version`; a DB with
 *   a different version is rejected with instructions to delete and re-index.
 */

import Database from "better-sqlite3";
import { mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ZPDB_DIR, DB_PATH, EMBED_DIM } from "./constants.js";
import { expandCjk } from "./fts.js";

export { ZPDB_DIR, DB_PATH, EMBED_DIM };

/**
 * Locate the sqlite-vector (github.com/sqliteai/sqlite-vector) shared library in ~/.zpdb.
 * Its release tarballs ship `vector.{dylib,so,dll}`. (`sqlite-vec`'s `vec0.*` is a different
 * extension with a different API and cannot be used.)
 */
function findVectorExt(): string {
  for (const ext of [".dylib", ".so", ".dll", ""]) {
    if (existsSync(join(ZPDB_DIR, "vector" + ext))) return join(ZPDB_DIR, "vector");
  }
  throw new Error(
    `sqlite-vector not found in ${ZPDB_DIR}.\n` +
    `Expected vector.{dylib,so,dll} from https://github.com/sqliteai/sqlite-vector/releases\n` +
    `(not sqlite-vec). Run: zp rag setup`,
  );
}

/** Bump when the schema changes (see "Schema policy" above). */
export const SCHEMA_VERSION = 3;

/** Create the schema on a fresh DB, or reject a DB written with a different schema version. */
export function ensureSchema(db: Database.Database): void {
  // Used by the chunks_ai/chunks_ad triggers — must exist on every connection that writes chunks.
  db.function("zp_fts", { deterministic: true }, (text) => expandCjk(text as string | null));
  const hasTables = (db.prepare("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'papers'").pluck().get() as number) > 0;
  const version = db.pragma("user_version", { simple: true }) as number;
  if (hasTables && version !== SCHEMA_VERSION) {
    throw new Error(
      `RAG database ${db.name} uses an outdated schema (v${version}, expected v${SCHEMA_VERSION}).\n` +
      `It is a rebuildable cache: delete it and re-index with 'zp rag index-collection'.`,
    );
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS papers (
      item_key    TEXT PRIMARY KEY,
      title       TEXT NOT NULL,
      creators    TEXT NOT NULL DEFAULT '',
      date        TEXT NOT NULL DEFAULT '',
      doi         TEXT,
      abstract    TEXT,
      tags        TEXT,
      total_pages INTEGER DEFAULT 0,
      indexed_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS note_versions (
      note_key    TEXT PRIMARY KEY,
      item_key    TEXT NOT NULL REFERENCES papers(item_key) ON DELETE CASCADE,
      note_type   TEXT NOT NULL,
      note_title  TEXT NOT NULL,
      version     INTEGER NOT NULL,
      html_hash   TEXT NOT NULL,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      generator   TEXT,
      source_hash TEXT,
      embed_model TEXT NOT NULL DEFAULT '',
      indexed_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chunks (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      item_key    TEXT NOT NULL REFERENCES papers(item_key) ON DELETE CASCADE,
      note_key    TEXT NOT NULL REFERENCES note_versions(note_key) ON DELETE CASCADE,
      chunk_idx   INTEGER NOT NULL,
      heading     TEXT,
      content     TEXT NOT NULL,
      char_count  INTEGER NOT NULL,
      embedding   BLOB,
      source_type TEXT NOT NULL DEFAULT 'note',
      page_ref    TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Contentless FTS over zp_fts()-expanded text (CJK bigrams, see fts.ts). Contentless on purpose: the index holds
    -- expanded tokens, so a 'rebuild' from the raw chunks table would silently break Chinese/Japanese search.
    CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
      content, heading,
      content='',
      tokenize='porter unicode61'
    );

    CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
      INSERT INTO chunks_fts(rowid, content, heading)
      VALUES (new.id, zp_fts(new.content), zp_fts(new.heading));
    END;
    CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
      INSERT INTO chunks_fts(chunks_fts, rowid, content, heading)
      VALUES ('delete', old.id, zp_fts(old.content), zp_fts(old.heading));
    END;

    CREATE INDEX IF NOT EXISTS idx_chunks_item ON chunks(item_key);
    CREATE INDEX IF NOT EXISTS idx_chunks_note ON chunks(note_key);
    CREATE INDEX IF NOT EXISTS idx_chunks_source_type ON chunks(source_type);
    CREATE INDEX IF NOT EXISTS idx_note_ver_item ON note_versions(item_key);
  `);
  db.pragma(`user_version = ${SCHEMA_VERSION}`);
}

const VECTOR_OPTS = `dimension=${EMBED_DIM},type=FLOAT32,distance=COSINE,normalized=1`;
const preparedConnections = new WeakSet<Database.Database>();

/**
 * Register the embedding column with sqlite-vector and (re)build its INT8 quantized copy.
 * Runs once per connection (searches reuse it); indexing passes `force` after writing new vectors.
 * Rows written by *another* process after this connection prepared are picked up on the next open.
 */
export function ensureVectorIndex(db: Database.Database, force = false): boolean {
  if (!force && preparedConnections.has(db)) return true;
  const hasEmbeddings = (db.prepare("SELECT COUNT(*) FROM chunks WHERE embedding IS NOT NULL").pluck().get() as number) > 0;
  if (!hasEmbeddings) return false;
  db.prepare(`SELECT vector_init('chunks', 'embedding', '${VECTOR_OPTS}')`).run();
  db.prepare(`SELECT vector_quantize('chunks', 'embedding', 'qtype=INT8')`).run();
  preparedConnections.add(db);
  return true;
}

export interface RagDb {
  db: Database.Database;
  close(): void;
}

/** Open (or create) the RAG database with schema + vector extension. */
export function openRagDb(dbPath?: string): RagDb {
  const path = dbPath ?? DB_PATH;
  mkdirSync(ZPDB_DIR, { recursive: true });

  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");

  // Load sqlite-vector (deferred — only fails when actually opening the DB)
  const vectorExt = findVectorExt();
  db.loadExtension(vectorExt);
  const ver = db.prepare("SELECT vector_version()").pluck().get();
  const backend = db.prepare("SELECT vector_backend()").pluck().get();
  console.error(`[rag] sqlite-vector ${ver} (${backend})`);

  try {
    ensureSchema(db);
  } catch (err) {
    db.close();
    throw err;
  }

  ensureVectorIndex(db);

  return {
    db,
    close() { db.close(); },
  };
}
