/** Shared constants for the RAG module. */

import { join, resolve } from "node:path";
import { homedir } from "node:os";

/**
 * Data directory (RAG database, sqlite-vector extension, model cache, extracted PDFs, config, outbox).
 * Defaults to ~/.zpdb; set ZPDB_DIR to relocate it (separate profiles, tests, a bigger disk).
 */
export const ZPDB_DIR = process.env.ZPDB_DIR ? resolve(process.env.ZPDB_DIR) : join(homedir(), ".zpdb");
export const DB_PATH = join(ZPDB_DIR, "rag.db");
export const CONFIG_PATH = join(ZPDB_DIR, "config.json");
/** Embedding models are cached here (see embed.ts). */
export const MODELS_DIR = join(ZPDB_DIR, "models");
export const EMBED_DIM = 384; // All supported models use 384 dimensions

/** sqlite-vector release the RAG module is built and tested against (github.com/sqliteai/sqlite-vector). */
export const VECTOR_EXT_VERSION = "1.1.0";
