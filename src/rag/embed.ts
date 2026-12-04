/**
 * Embedding provider — local embeddings via @huggingface/transformers (ONNX, CPU).
 *
 * The default is a compact multilingual model (bekko, 124 MB). All supported models produce 384-dim vectors (the index is fixed at 384 — see EMBED_DIM).
 * The model is chosen in the active config file (`"model": "<id>"`, see src/config.ts) or with
 * `zp rag set-model <id>`; list them with `zp rag models`.
 *
 * Models are downloaded once from huggingface.co (or the mirror in $HF_ENDPOINT) and cached in
 * <ZPDB_DIR>/models, so they survive `npx` cache cleanups and need no write access to node_modules.
 * A cache that an older build left inside node_modules is reused as-is (no re-download).
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { EMBED_DIM, MODELS_DIR } from "./constants.js";
import { patchConfig, readRawConfig } from "../config.js";

export const DEFAULT_MODEL = "hotchpotch/bekko-embedding-v1-a8m";

export interface ModelInfo {
  id: string;
  dim: number;
  /** e5-style models need "query: " / "passage: " prefixes. */
  prefix: boolean;
  /** How token vectors become one vector — as the model was trained (its sentence-transformers 1_Pooling config). */
  pooling: "mean" | "cls";
  languages: string;
  /** Approximate one-time download size (fp32 ONNX weights), in MB. */
  sizeMB: number;
}

export const SUPPORTED_MODELS: Record<string, ModelInfo> = {
  "hotchpotch/bekko-embedding-v1-a8m": {
    id: "hotchpotch/bekko-embedding-v1-a8m",
    dim: 384, prefix: false, pooling: "mean", languages: "100+ (compact 8M params, 8k context) — default", sizeMB: 124,
  },
  "Xenova/all-MiniLM-L6-v2": {
    id: "Xenova/all-MiniLM-L6-v2",
    dim: 384, prefix: false, pooling: "mean", languages: "English", sizeMB: 86,
  },
  "Xenova/multilingual-e5-small": {
    id: "Xenova/multilingual-e5-small",
    dim: 384, prefix: true, pooling: "mean", languages: "100+ (Chinese, Japanese, Korean, German, French, etc.)", sizeMB: 448,
  },
  "Xenova/paraphrase-multilingual-MiniLM-L12-v2": {
    id: "Xenova/paraphrase-multilingual-MiniLM-L12-v2",
    dim: 384, prefix: false, pooling: "mean", languages: "50+ (best cross-lingual discrimination)", sizeMB: 448,
  },
  "onnx-community/granite-embedding-97m-multilingual-r2-ONNX": {
    id: "onnx-community/granite-embedding-97m-multilingual-r2-ONNX",
    dim: 384, prefix: false, pooling: "cls", languages: "200+ (IBM 2026, 32k context, Apache 2.0)", sizeMB: 372,
  },
};

/** The embedding model from the active config file (default: bekko-embedding-v1-a8m). */
export function getConfiguredModel(): string {
  const m = readRawConfig().model;
  return typeof m === "string" && m ? m : DEFAULT_MODEL;
}

/** Persist the model choice into the active config file (other keys preserved). Returns the file path. */
export function setConfiguredModel(modelId: string): string {
  return patchConfig({ model: modelId });
}

/** Info for the currently configured model. */
export function getModelInfo(): ModelInfo {
  const id = getConfiguredModel();
  return SUPPORTED_MODELS[id] ?? { id, dim: EMBED_DIM, prefix: false, pooling: "mean", languages: "unknown", sizeMB: 0 };
}

/**
 * Which cache directory to use for a model: the persistent ZPDB models dir, unless the model is only
 * present in the library's legacy default cache (then reuse it rather than download it again).
 */
export function resolveModelCacheDir(
  modelId: string,
  dirs: { modelsDir: string; legacyDir?: string | null } = { modelsDir: MODELS_DIR },
): string {
  const has = (dir: string) => existsSync(join(dir, ...modelId.split("/")));
  if (!has(dirs.modelsDir) && dirs.legacyDir && has(dirs.legacyDir)) return dirs.legacyDir;
  return dirs.modelsDir;
}

// Pipeline singleton — lazy-loaded, resets on model switch.
// Typed as unknown because @huggingface/transformers types vary across versions.
let _pipeline: unknown = null;
let _loading: Promise<unknown> | null = null;
let _loadedModel: string | null = null;
let _legacyCacheDir: string | null | undefined;

type Pipe = (input: string | string[], opts: Record<string, unknown>) => Promise<{ data: Float32Array; dims?: number[] }>;

async function getPipeline(): Promise<Pipe> {
  const modelId = getConfiguredModel();
  if (_loadedModel && _loadedModel !== modelId) {
    const p = _pipeline as { dispose?: () => Promise<void> };
    if (p?.dispose) await p.dispose();
    _pipeline = null;
    _loading = null;
    _loadedModel = null;
  }
  if (_pipeline) return _pipeline as Pipe;
  if (_loading) return (await _loading) as Pipe;

  _loading = (async () => {
    const { pipeline, env } = await import("@huggingface/transformers");
    if (_legacyCacheDir === undefined) _legacyCacheDir = env.cacheDir; // library default, captured once
    const endpoint = process.env.HF_ENDPOINT;
    if (endpoint) env.remoteHost = endpoint.replace(/\/*$/, "/");
    env.cacheDir = resolveModelCacheDir(modelId, { modelsDir: MODELS_DIR, legacyDir: _legacyCacheDir });

    const size = SUPPORTED_MODELS[modelId]?.sizeMB;
    // transformers.js reports 'download' progress for cache hits too, so decide from the cache itself.
    const cached = existsSync(join(env.cacheDir, ...modelId.split("/"), "onnx", "model.onnx"));
    console.error(
      cached
        ? `[rag] loading embedding model ${modelId} from local cache (${env.cacheDir})`
        : `[rag] downloading embedding model ${modelId}${size ? ` (≈ ${size} MB, one-time)` : ""} from ${env.remoteHost} → ${env.cacheDir}`,
    );
    const lastBucket = new Map<string, number>();
    try {
      _pipeline = await pipeline("feature-extraction", modelId, {
        dtype: "fp32",
        progress_callback: (p: { status?: string; file?: string; progress?: number }) => {
          if (cached || p.status !== "progress" || !p.file || typeof p.progress !== "number") return;
          const bucket = Math.floor(p.progress / 20) * 20; // log every 20% per file
          if (bucket > (lastBucket.get(p.file) ?? -1)) {
            lastBucket.set(p.file, bucket);
            console.error(`[rag] downloading ${p.file}: ${bucket}%`);
          }
        },
      });
    } catch (err) {
      _loading = null; // allow a retry instead of caching the failure
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Could not load embedding model ${modelId}: ${msg.split("\n")[0]}\n` +
        `It is downloaded once from ${env.remoteHost} and cached in ${env.cacheDir}. ` +
        `Check your network, or set HF_ENDPOINT to a mirror (e.g. https://hf-mirror.com), then retry or run: zp rag setup`,
      );
    }
    _loadedModel = modelId;
    console.error("[rag] embedding model ready");
    return _pipeline;
  })();
  return (await _loading) as Pipe;
}

/** The vector dimension of an output tensor; throws if it does not match the index. */
export function assertEmbeddingDim(out: { data: Float32Array; dims?: number[] }, count: number, modelId: string): number {
  const dim = out.dims?.length ? out.dims[out.dims.length - 1] : Math.round(out.data.length / Math.max(count, 1));
  if (dim !== EMBED_DIM) {
    throw new Error(
      `Embedding model ${modelId} produces ${dim}-dimensional vectors, but the RAG index is fixed at ${EMBED_DIM}. ` +
      `Pick a model from 'zp rag models'.`,
    );
  }
  return dim;
}

/** Embed a single query text → Float32Array(384). Adds the "query:" prefix for e5 models. */
export async function embedText(text: string): Promise<Float32Array> {
  const pipe = await getPipeline();
  const info = getModelInfo();
  const out = await pipe(info.prefix ? `query: ${text}` : text, { pooling: info.pooling, normalize: true });
  assertEmbeddingDim(out, 1, info.id);
  return new Float32Array(out.data);
}

/** Embed passages for storage (adds the "passage:" prefix for e5 models) → one Float32Array(384) each. */
export async function embedBatch(texts: string[], batchSize = 32): Promise<Float32Array[]> {
  const pipe = await getPipeline();
  const info = getModelInfo();
  const results: Float32Array[] = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const input = info.prefix ? batch.map((t) => `passage: ${t}`) : batch;
    const out = await pipe(input, { pooling: info.pooling, normalize: true });
    const dim = assertEmbeddingDim(out, batch.length, info.id);
    for (let j = 0; j < batch.length; j++) {
      results.push(new Float32Array(out.data.slice(j * dim, (j + 1) * dim)));
    }
    if (texts.length > batchSize) {
      console.error(`[rag] embedded ${Math.min(i + batchSize, texts.length)}/${texts.length}`);
    }
  }
  return results;
}

/** Convert Float32Array to Buffer for SQLite BLOB storage. */
export function f32ToBlob(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

/** Convert SQLite BLOB back to Float32Array. */
export function blobToF32(blob: Buffer): Float32Array {
  const ab = new ArrayBuffer(blob.byteLength);
  new Uint8Array(ab).set(blob);
  return new Float32Array(ab);
}
