/**
 * RAG module — public API re-exports.
 */

// Constants
export { ZPDB_DIR, DB_PATH, CONFIG_PATH, MODELS_DIR, EMBED_DIM, VECTOR_EXT_VERSION } from "./constants.js";

// Database
export { openRagDb, ensureVectorIndex, SCHEMA_VERSION, type RagDb } from "./db.js";

// Chunking
export { chunkMarkdown, htmlToText, estimateTokens, type Chunk } from "./chunker.js";

// Embedding
export { embedText, embedBatch, f32ToBlob, blobToF32 } from "./embed.js";
export { getConfiguredModel, setConfiguredModel, getModelInfo, SUPPORTED_MODELS, DEFAULT_MODEL, resolveModelCacheDir } from "./embed.js";
export type { ModelInfo } from "./embed.js";

// Ingestion
export { indexNote, indexPages, upsertPaper, needsReindex, removeNote, removePaper, removeStaleNotes, getStats, getStatsByTab, pagesNoteKey, PAGE_TEXT_TYPE } from "./ingest.js";
export type { NoteToIngest, PageToIngest, PaperMeta, RagStats, PagesIndexResult } from "./ingest.js";

// Query
export { search, getPaperChunks } from "./query.js";
export type { SearchResult, SearchOptions } from "./query.js";

// Sync
export { syncPaper, syncPapersBatch, syncPaperPages, syncPaperAll, syncCollectionFull, reindexAll, pruneStale, selectLatestNotes, isItemGone } from "./sync.js";
export type { SyncResult } from "./sync.js";
