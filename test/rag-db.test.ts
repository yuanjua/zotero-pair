import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { ensureSchema, SCHEMA_VERSION } from "../src/rag/db.js";

describe("RAG schema versioning", () => {
  it("creates the schema (incl. lineage columns) on a fresh DB and stamps user_version", () => {
    const db = new Database(":memory:");
    ensureSchema(db);
    expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    const cols = (db.prepare("PRAGMA table_info(note_versions)").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(["generator", "source_hash"]));
    db.close();
  });

  it("is idempotent on an up-to-date DB", () => {
    const db = new Database(":memory:");
    ensureSchema(db);
    expect(() => ensureSchema(db)).not.toThrow();
    db.close();
  });

  it("rejects a pre-versioned DB with delete-and-reindex instructions", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE papers (item_key TEXT PRIMARY KEY, title TEXT)");
    expect(() => ensureSchema(db)).toThrow(/outdated schema[\s\S]*delete it and re-index/);
    db.close();
  });
});
