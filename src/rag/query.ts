/**
 * RAG query engine — semantic + keyword hybrid search.
 *
 * Search strategies:
 *   1. Vector search (cosine similarity via sqlite-vector)
 *   2. FTS5 keyword search (BM25 scoring)
 *   3. Hybrid: combine both with RRF (Reciprocal Rank Fusion)
 *
 * Filters:
 *   - By paper (item_key)
 *   - By source type (catalogue, semantic_index, page_text)
 *   - By heading substring
 *   - By page reference
 */

import type Database from "better-sqlite3";
import { embedText, f32ToBlob, getConfiguredModel } from "./embed.js";
import { ensureVectorIndex } from "./db.js";
import { ftsMatchQuery } from "./fts.js";

export interface SearchResult {
  chunkId: number;
  itemKey: string;
  noteKey: string;
  heading: string | null;
  content: string;
  sourceType: string;
  pageRef: string | null;
  score: number;
  method: "vector" | "fts" | "hybrid";
  // Joined from papers
  paperTitle?: string;
  creators?: string;
}

export interface SearchOptions {
  /** Max results to return */
  limit?: number;
  /** Filter to specific paper(s) */
  itemKeys?: string[];
  /** Filter to source types */
  sourceTypes?: string[];
  /** Filter to heading substring */
  headingFilter?: string;
  /** Search mode */
  mode?: "vector" | "fts" | "hybrid";
  /** RRF constant (default 60) */
  rrfK?: number;
}

const DEFAULT_LIMIT = 10;
const DEFAULT_RRF_K = 60;

/**
 * Semantic vector search (cosine, sqlite-vector streaming scan; filters are applied in SQL *before* LIMIT,
 * so filtering to one paper still returns `limit` hits of that paper).
 * Only chunks embedded with the current model take part — vectors from another model live in a different space.
 */
async function vectorSearch(
  db: Database.Database, query: string, limit: number, filters: { itemKeys?: string[]; sourceTypes?: string[] },
): Promise<Array<{ chunkId: number; score: number }>> {
  const model = getConfiguredModel();
  const total = db.prepare("SELECT COUNT(*) FROM chunks WHERE embedding IS NOT NULL").pluck().get() as number;
  if (total === 0) return [];
  const usable = db.prepare(`
    SELECT COUNT(*) FROM chunks c JOIN note_versions nv ON nv.note_key = c.note_key
    WHERE c.embedding IS NOT NULL AND nv.embed_model = ?
  `).pluck().get(model) as number;
  if (usable < total) {
    console.error(
      `[rag] ${total - usable} of ${total} chunks were embedded with a different model and are skipped by vector search ` +
      `(keyword search still covers them). Re-embed with: zp rag reindex`,
    );
  }
  if (usable === 0 || !ensureVectorIndex(db)) return [];

  const blob = f32ToBlob(await embedText(query));
  const wheres = ["nv.embed_model = ?"];
  const params: unknown[] = [model];
  if (filters.itemKeys?.length) {
    wheres.push(`c.item_key IN (${filters.itemKeys.map(() => "?").join(",")})`);
    params.push(...filters.itemKeys);
  }
  if (filters.sourceTypes?.length) {
    wheres.push(`c.source_type IN (${filters.sourceTypes.map(() => "?").join(",")})`);
    params.push(...filters.sourceTypes);
  }
  const rows = db.prepare(`
    SELECT c.id AS chunkId, v.distance AS dist
    FROM vector_quantize_scan('chunks', 'embedding', ?) AS v
    JOIN chunks c ON c.id = v.rowid
    JOIN note_versions nv ON nv.note_key = c.note_key
    WHERE ${wheres.join(" AND ")}
    ORDER BY v.distance ASC
    LIMIT ?
  `).all(blob, ...params, limit) as Array<{ chunkId: number; dist: number }>;

  return rows.map((r) => ({ chunkId: r.chunkId, score: 1.0 - r.dist })); // cosine distance → similarity
}

/** FTS5 keyword search with BM25 scoring. */
function ftsSearch(
  db: Database.Database, query: string, limit: number, filters: { itemKeys?: string[]; sourceTypes?: string[] },
): Array<{ chunkId: number; score: number }> {
  const wheres: string[] = [];
  const params: unknown[] = [];

  // Bare word tokens only (CJK as bigrams, like the index) — user punctuation/operators must not become FTS syntax.
  const ftsQuery = ftsMatchQuery(query);
  if (!ftsQuery) return [];

  if (filters.itemKeys?.length) {
    wheres.push(`c.item_key IN (${filters.itemKeys.map(() => "?").join(",")})`);
    params.push(...filters.itemKeys);
  }
  if (filters.sourceTypes?.length) {
    wheres.push(`c.source_type IN (${filters.sourceTypes.map(() => "?").join(",")})`);
    params.push(...filters.sourceTypes);
  }
  const extraWhere = wheres.length ? `AND ${wheres.join(" AND ")}` : "";

  const sql = `
    SELECT c.id AS chunkId, -rank AS score
    FROM chunks_fts f
    JOIN chunks c ON c.id = f.rowid
    WHERE chunks_fts MATCH ?
    ${extraWhere}
    ORDER BY rank
    LIMIT ?
  `;

  return db.prepare(sql).all(ftsQuery, ...params, limit) as Array<{ chunkId: number; score: number }>;
}

/** Reciprocal Rank Fusion: merge vector + FTS results. */
function rrfMerge(
  vectorHits: Array<{ chunkId: number; score: number }>,
  ftsHits: Array<{ chunkId: number; score: number }>,
  k: number, limit: number,
): Array<{ chunkId: number; score: number; method: "hybrid" }> {
  const scores = new Map<number, number>();

  vectorHits.forEach((h, rank) => {
    scores.set(h.chunkId, (scores.get(h.chunkId) ?? 0) + 1 / (k + rank + 1));
  });
  ftsHits.forEach((h, rank) => {
    scores.set(h.chunkId, (scores.get(h.chunkId) ?? 0) + 1 / (k + rank + 1));
  });

  return Array.from(scores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([chunkId, score]) => ({ chunkId, score, method: "hybrid" as const }));
}

/** Hydrate chunk IDs into full SearchResult objects. */
function hydrate(
  db: Database.Database,
  hits: Array<{ chunkId: number; score: number; method?: string }>,
  method: "vector" | "fts" | "hybrid",
): SearchResult[] {
  if (hits.length === 0) return [];

  const ids = hits.map(h => h.chunkId);
  const placeholders = ids.map(() => "?").join(",");
  const sql = `
    SELECT c.id, c.item_key, c.note_key, c.heading, c.content, c.source_type, c.page_ref,
           p.title AS paper_title, p.creators
    FROM chunks c
    JOIN papers p ON p.item_key = c.item_key
    WHERE c.id IN (${placeholders})
  `;
  const rows = db.prepare(sql).all(...ids) as Array<{
    id: number; item_key: string; note_key: string; heading: string | null;
    content: string; source_type: string; page_ref: string | null;
    paper_title: string; creators: string;
  }>;

  const rowMap = new Map(rows.map(r => [r.id, r]));

  const out: SearchResult[] = [];
  for (const h of hits) {
    const r = rowMap.get(h.chunkId);
    if (!r) continue;
    out.push({
      chunkId: h.chunkId,
      itemKey: r.item_key,
      noteKey: r.note_key,
      heading: r.heading,
      content: r.content,
      sourceType: r.source_type,
      pageRef: r.page_ref,
      score: h.score,
      method: (h.method ?? method) as SearchResult["method"],
      paperTitle: r.paper_title,
      creators: r.creators,
    });
  }
  return out;
}

/** Main search entry point. */
export async function search(db: Database.Database, query: string, opts: SearchOptions = {}): Promise<SearchResult[]> {
  const limit = opts.limit ?? DEFAULT_LIMIT;
  const mode = opts.mode ?? "hybrid";
  const rrfK = opts.rrfK ?? DEFAULT_RRF_K;
  const filters = { itemKeys: opts.itemKeys, sourceTypes: opts.sourceTypes };

  console.error(`[rag] search "${query.substring(0, 60)}..." mode=${mode} limit=${limit}`);

  if (mode === "vector") {
    const hits = await vectorSearch(db, query, limit, filters);
    return hydrate(db, hits, "vector");
  }

  if (mode === "fts") {
    const hits = ftsSearch(db, query, limit, filters);
    return hydrate(db, hits, "fts");
  }

  // Hybrid: run both, merge with RRF
  const [vecHits, ftsHits] = await Promise.all([
    vectorSearch(db, query, limit * 2, filters),
    Promise.resolve(ftsSearch(db, query, limit * 2, filters)),
  ]);
  const merged = rrfMerge(vecHits, ftsHits, rrfK, limit);
  return hydrate(db, merged, "hybrid");
}

/** Get all chunks for a paper (no query, just retrieve). */
export function getPaperChunks(db: Database.Database, itemKey: string): SearchResult[] {
  const sql = `
    SELECT c.id, c.item_key, c.note_key, c.heading, c.content, c.source_type, c.page_ref,
           p.title AS paper_title, p.creators
    FROM chunks c
    JOIN papers p ON p.item_key = c.item_key
    WHERE c.item_key = ?
    ORDER BY c.note_key, c.chunk_idx
  `;
  const rows = db.prepare(sql).all(itemKey) as Array<{
    id: number; item_key: string; note_key: string; heading: string | null;
    content: string; source_type: string; page_ref: string | null;
    paper_title: string; creators: string;
  }>;

  return rows.map(r => ({
    chunkId: r.id,
    itemKey: r.item_key,
    noteKey: r.note_key,
    heading: r.heading,
    content: r.content,
    sourceType: r.source_type,
    pageRef: r.page_ref,
    score: 1.0,
    method: "fts" as const,
    paperTitle: r.paper_title,
    creators: r.creators,
  }));
}
