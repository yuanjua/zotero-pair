/**
 * Offline Write Outbox (~/.zpdb/pending-writes/).
 *
 * When Zotero is NOT running, we NEVER write directly to zotero.sqlite
 * (that risks corrupting Zotero Sync versions and DB locks). Instead,
 * validated note payloads are queued here and flushed via Zotero's
 * `/ingest-write` (`saveTx()`) when Zotero is back online.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { ZPDB_DIR } from "../rag/constants.js";
import { join } from "node:path";
import type { ZoteroPairClient } from "./index.js";

export const DEFAULT_OUTBOX_DIR = join(ZPDB_DIR, "pending-writes");

export interface PendingNotePayload {
  parentKey: string;
  prefix: string;
  tag: string;
  notes: Array<{ html: string; extraTags?: string[] }>;
}

export interface PendingWriteEntry {
  id: string;
  createdAt: string;
  parentKey: string;
  skill?: string;
  message?: string;
  payload: PendingNotePayload;
  filePath?: string;
}

export interface FlushReport {
  total: number;
  flushed: Array<{ id: string; parentKey: string; createdCount: number }>;
  failed: Array<{ id: string; parentKey: string; error: string }>;
  remaining: number;
}

/** Save a validated note payload into the local pending-writes outbox. */
export function enqueuePendingWrite(
  input: { parentKey: string; payload: PendingNotePayload; skill?: string; message?: string },
  outboxDir = DEFAULT_OUTBOX_DIR,
): PendingWriteEntry {
  mkdirSync(outboxDir, { recursive: true });
  const ts = Date.now();
  const safeKey = input.parentKey.replace(/[^A-Za-z0-9_-]/g, "_");
  const id = `${ts}-${safeKey}`;
  const filePath = join(outboxDir, `${id}.json`);
  const entry: PendingWriteEntry = {
    id,
    createdAt: new Date(ts).toISOString(),
    parentKey: input.parentKey,
    skill: input.skill,
    message: input.message,
    payload: input.payload,
  };
  writeFileSync(filePath, JSON.stringify(entry, null, 2));
  return { ...entry, filePath };
}

/** List all pending write entries in chronological order. */
export function listPendingWrites(outboxDir = DEFAULT_OUTBOX_DIR): PendingWriteEntry[] {
  if (!existsSync(outboxDir)) return [];
  const files = readdirSync(outboxDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  const entries: PendingWriteEntry[] = [];
  for (const fn of files) {
    const fp = join(outboxDir, fn);
    try {
      const parsed = JSON.parse(readFileSync(fp, "utf-8")) as PendingWriteEntry;
      entries.push({ ...parsed, filePath: fp });
    } catch { /* skip corrupt entry */ }
  }
  return entries;
}

/** Flush all pending outbox writes into a running Zotero instance via `/ingest-write`. */
export async function flushPendingWrites(
  zp: ZoteroPairClient,
  outboxDir = DEFAULT_OUTBOX_DIR,
): Promise<FlushReport> {
  const entries = listPendingWrites(outboxDir);
  const flushed: FlushReport["flushed"] = [];
  const failed: FlushReport["failed"] = [];

  for (const entry of entries) {
    try {
      const res = await zp.rawPost<Record<string, unknown>>(
        "/ingest-write",
        entry.payload as unknown as Record<string, unknown>,
      );
      if (res.error) {
        failed.push({ id: entry.id, parentKey: entry.parentKey, error: String(res.error) });
        continue;
      }
      if (entry.filePath && existsSync(entry.filePath)) {
        unlinkSync(entry.filePath);
      }
      const created = Array.isArray(res.created) ? res.created.length : entry.payload.notes.length;
      flushed.push({ id: entry.id, parentKey: entry.parentKey, createdCount: created });
    } catch (e) {
      failed.push({
        id: entry.id,
        parentKey: entry.parentKey,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return {
    total: entries.length,
    flushed,
    failed,
    remaining: failed.length,
  };
}
