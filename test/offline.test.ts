import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OfflineZoteroReader } from "../src/sdk/offline.js";
import { enqueuePendingWrite, listPendingWrites, flushPendingWrites } from "../src/sdk/outbox.js";
import type { ZoteroPairClient } from "../src/sdk/index.js";

function createMockZoteroDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "zp-offline-test-"));
  const dbPath = join(dir, "zotero.sqlite");
  const db = new Database(dbPath);

  db.exec(`
    CREATE TABLE itemTypes (itemTypeID INTEGER PRIMARY KEY, typeName TEXT);
    CREATE TABLE items (itemID INTEGER PRIMARY KEY, itemTypeID INTEGER, dateAdded TEXT, dateModified TEXT, libraryID INTEGER, key TEXT);
    CREATE TABLE deletedItems (itemID INTEGER PRIMARY KEY);
    CREATE TABLE fields (fieldID INTEGER PRIMARY KEY, fieldName TEXT);
    CREATE TABLE itemDataValues (valueID INTEGER PRIMARY KEY, value TEXT);
    CREATE TABLE itemData (itemID INTEGER, fieldID INTEGER, valueID INTEGER);
    CREATE TABLE creators (creatorID INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT);
    CREATE TABLE itemCreators (itemID INTEGER, creatorID INTEGER, orderIndex INTEGER);
    CREATE TABLE collections (collectionID INTEGER PRIMARY KEY, collectionName TEXT, parentCollectionID INTEGER, libraryID INTEGER, key TEXT);
    CREATE TABLE collectionItems (collectionID INTEGER, itemID INTEGER, orderIndex INTEGER);
    CREATE TABLE itemAttachments (itemID INTEGER PRIMARY KEY, parentItemID INTEGER, contentType TEXT, path TEXT);
    CREATE TABLE itemNotes (itemID INTEGER PRIMARY KEY, parentItemID INTEGER, note TEXT, title TEXT);
    CREATE TABLE tags (tagID INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE itemTags (itemID INTEGER, tagID INTEGER);
    CREATE TABLE itemAnnotations (itemID INTEGER PRIMARY KEY, parentItemID INTEGER, type TEXT, text TEXT, comment TEXT, color TEXT, pageLabel TEXT, sortIndex TEXT);

    INSERT INTO itemTypes VALUES (1, 'journalArticle'), (2, 'attachment'), (3, 'note'), (4, 'annotation');
    INSERT INTO fields VALUES (1, 'title'), (2, 'date'), (3, 'abstractNote'), (4, 'DOI');

    -- Paper 1: Mamba (indexed)
    INSERT INTO items VALUES (10, 1, '2026-01-01', '2026-01-02', 1, 'MAMBA001');
    INSERT INTO itemDataValues VALUES (1, 'Mamba: Linear-Time Sequence Modeling with Selective State Spaces'), (2, '2024'), (3, 'Selective state space model with hardware-aware scan.'), (4, '10.48550/arXiv.2312.00752');
    INSERT INTO itemData VALUES (10, 1, 1), (10, 2, 2), (10, 3, 3), (10, 4, 4);
    INSERT INTO creators VALUES (1, 'Albert', 'Gu'), (2, 'Tri', 'Dao');
    INSERT INTO itemCreators VALUES (10, 1, 0), (10, 2, 1);

    -- Paper 1 PDF attachment
    INSERT INTO items VALUES (11, 2, '2026-01-01', '2026-01-01', 1, 'ATT00001');
    INSERT INTO itemAttachments VALUES (11, 10, 'application/pdf', 'storage:mamba.pdf');

    -- Paper 1 Notes (v1 and v2)
    INSERT INTO items VALUES (12, 3, '2026-01-02', '2026-01-02', 1, 'NOTE0001');
    INSERT INTO itemNotes VALUES (12, 10, '<h1>[ZP-Index] Semantic Index</h1><p>Old version</p>', '[ZP-Index] Semantic Index');  -- written by an early release
    INSERT INTO items VALUES (13, 3, '2026-01-03', '2026-01-03', 1, 'NOTE0002');
    INSERT INTO itemNotes VALUES (13, 10, '<h1>Semantic Index v2</h1><p>Updated Cornell note</p>', 'Semantic Index v2');
    INSERT INTO items VALUES (15, 3, '2026-01-04', '2026-01-04', 1, 'NOTE0003');
    INSERT INTO itemNotes VALUES (15, 10, '<h1>My reading notes</h1><p>Not written by Zotero Pair</p>', 'My reading notes');
    INSERT INTO tags VALUES (1, 'Agent-Summary'), (2, 'SSM');
    INSERT INTO itemTags VALUES (10, 2), (12, 1), (13, 1);

    -- Paper 1 Annotation
    INSERT INTO items VALUES (14, 4, '2026-01-02', '2026-01-02', 1, 'ANNO0001');
    INSERT INTO itemAnnotations VALUES (14, 11, 'highlight', 'selective scan', 'key insight', '#ffd400', '5', '00004|000000');

    -- Paper 2: Transformer (unindexed)
    INSERT INTO items VALUES (20, 1, '2026-01-01', '2026-01-01', 1, 'TRANS001');
    INSERT INTO itemDataValues VALUES (5, 'Attention Is All You Need'), (6, '2017');
    INSERT INTO itemData VALUES (20, 1, 5), (20, 2, 6);
    INSERT INTO creators VALUES (3, 'Ashish', 'Vaswani');
    INSERT INTO itemCreators VALUES (20, 3, 0);

    -- Collection
    INSERT INTO collections VALUES (1, 'Sequence Models', NULL, 1, 'COL00001');
    INSERT INTO collectionItems VALUES (1, 10, 0), (1, 20, 1);
  `);

  db.close();

  // Create actual PDF file in storage/ATT00001/mamba.pdf
  const storageDir = join(dir, "storage", "ATT00001");
  mkdirSync(storageDir, { recursive: true });
  writeFileSync(join(storageDir, "mamba.pdf"), "%PDF-1.4 mock");

  return dir;
}

describe("OfflineZoteroReader (read-only zotero.sqlite)", () => {
  let dataDir: string;
  let reader: OfflineZoteroReader;

  beforeEach(() => {
    dataDir = createMockZoteroDataDir();
    reader = new OfflineZoteroReader(dataDir);
  });

  afterEach(() => {
    reader.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("lists collections with accurate item and indexed counts", () => {
    const res = reader.collections();
    expect(res.count).toBe(1);
    expect(res.collections[0]).toMatchObject({
      key: "COL00001",
      name: "Sequence Models",
      itemCount: 2,
      indexedCount: 1,
    });
  });

  it("lists items inside a collection", () => {
    const res = reader.collection("COL00001");
    expect(res.source).toBe("offline-sqlite");
    expect(res.itemCount).toBe(2);
    const mamba = res.items.find((i) => i.key === "MAMBA001");
    const trans = res.items.find((i) => i.key === "TRANS001");
    expect(mamba?.hasIndex).toBe(true);
    expect(trans?.hasIndex).toBe(false);
  });

  it("searches library by query, author, and tag", () => {
    expect(reader.librarySearch({ query: "selective state" }).items.map((i) => i.key)).toEqual(["MAMBA001"]);
    expect(reader.librarySearch({ author: "Vaswani" }).items.map((i) => i.key)).toEqual(["TRANS001"]);
    expect(reader.librarySearch({ tag: "SSM" }).items.map((i) => i.key)).toEqual(["MAMBA001"]);
  });

  it("reads overview, annotations, and resolves local PDF storage path", () => {
    const ov = reader.overview("MAMBA001");
    expect(ov.meta.title).toContain("Mamba");
    expect(ov.meta.creators).toBe("Albert Gu, Tri Dao");
    expect(ov.annotations.length).toBe(1);
    expect(ov.annotations[0].text).toBe("selective scan");
    // every child note is listed; only Zotero Pair's carry a version and the agent flag
    expect(ov.existingNotes.length).toBe(3);
    const own = ov.existingNotes.find((n) => n.title === "My reading notes");
    expect(own).toMatchObject({ isAgentNote: false, version: undefined });
    expect(ov.existingNotes.find((n) => n.title === "Semantic Index v2")).toMatchObject({ isAgentNote: true, version: 2 });

    const pdf = reader.pdfPath("MAMBA001");
    expect(pdf.attachmentKey).toBe("ATT00001");
    expect(pdf.path).toBe(join(dataDir, "storage", "ATT00001", "mamba.pdf"));
  });

  it("reads latest note version by default and all versions with --all", () => {
    const latest = reader.readNote({ key: "MAMBA001" });
    expect(latest.totalVersions).toBe(2);
    expect(latest.notes.length).toBe(1);
    expect(latest.notes[0].version).toBe(2);
    expect(latest.notes[0].text).toContain("Updated Cornell note");

    const all = reader.readNote({ key: "MAMBA001", all: true });
    expect(all.notes.length).toBe(2);
  });

  it("recognises Zotero Pair notes by their tags, not their titles", () => {
    const all = reader.readNote({ key: "MAMBA001", all: true });
    expect(all.notes.map((n) => n.title).sort()).toEqual(["Semantic Index v2", "[ZP-Index] Semantic Index"]);
    expect(all.notes.some((n) => n.text.includes("Not written by Zotero Pair"))).toBe(false);
    // the early-release title still belongs to the same note, so v2 supersedes it
    expect(new Set(all.notes.map((n) => n.baseTitle))).toEqual(new Set(["Semantic Index"]));
  });
});

describe("Offline Write Outbox (~/.zpdb/pending-writes/)", () => {
  let outboxDir: string;

  beforeEach(() => {
    outboxDir = mkdtempSync(join(tmpdir(), "zp-outbox-test-"));
  });

  afterEach(() => {
    rmSync(outboxDir, { recursive: true, force: true });
  });

  it("enqueues, lists, and flushes pending writes cleanly", async () => {
    enqueuePendingWrite({
      parentKey: "MAMBA001",
      payload: {
        parentKey: "MAMBA001",
        tag: "Agent-Summary",
        notes: [{ html: "<h1>Semantic Index</h1><p>Note 1</p>" }],
      },
    }, outboxDir);

    enqueuePendingWrite({
      parentKey: "FAIL0001",
      payload: {
        parentKey: "FAIL0001",
        tag: "Agent-Summary",
        notes: [{ html: "<h1>Semantic Index</h1><p>Note 2</p>" }],
      },
    }, outboxDir);

    expect(listPendingWrites(outboxDir).length).toBe(2);

    const mockZp = {
      rawPost: async (_path: string, body: Record<string, unknown>) => {
        if (body.parentKey === "FAIL0001") return { error: "Parent item not found" };
        return { ok: true, created: [{ key: "NEW1", title: "Note" }] };
      },
    } as unknown as ZoteroPairClient;

    const report = await flushPendingWrites(mockZp, outboxDir);
    expect(report.total).toBe(2);
    expect(report.flushed.length).toBe(1);
    expect(report.flushed[0].parentKey).toBe("MAMBA001");
    expect(report.failed.length).toBe(1);
    expect(report.failed[0].parentKey).toBe("FAIL0001");
    expect(report.remaining).toBe(1);

    // Succeeded entry deleted, failed entry retained for retry
    const remaining = listPendingWrites(outboxDir);
    expect(remaining.length).toBe(1);
    expect(remaining[0].parentKey).toBe("FAIL0001");
  });
});
