#!/usr/bin/env node
/**
 * CI helper: install only the sqlite-vector extension into ~/.zpdb (or $ZPDB_DIR) so the DB-backed unit tests run
 * for real. (`zp rag setup` does this too, but also downloads the 124 MB embedding model, which unit tests don't need.)
 * Requires `npm run build` first.
 */
import { installVectorExtension } from "../dist/rag/setup.js";

const step = await installVectorExtension();
console.log(`[ci] sqlite-vector: ${step.ok ? "ok" : "FAILED"} — ${step.detail}`);
if (!step.ok) { if (step.fix) console.error(`[ci] fix: ${step.fix}`); process.exit(1); }
