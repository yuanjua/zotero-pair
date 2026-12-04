/**
 * Offline read-only Zotero SQLite reader.
 *
 * Allows `zp` CLI to read metadata, collections, notes, annotations, and resolve
 * local PDF attachment paths even when Zotero is NOT running.
 *
 * Strictly READ-ONLY — never writes to zotero.sqlite (writes go through the
 * outbox queue in ./outbox.ts and are flushed via Zotero's saveTx() when online).
 */

import Database from "better-sqlite3";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AnnotationInfo,
  CollectionItem,
  CollectionResult,
  CollectionsListResult,
  CollectionSummary,
  ExistingNote,
  ItemChild,
  ItemDetailResult,
  LibrarySearchItem,
  LibrarySearchResult,
  OverviewResult,
  ReadNoteEntry,
  ReadNoteResult,
} from "./types.js";

/** Locate the local Zotero data directory containing zotero.sqlite. */
export function findZoteroDataDir(override?: string): string | null {
  const candidates = [
    override,
    process.env.ZOTERO_DATA_DIR,
    join(homedir(), "Zotero"),
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    if (existsSync(join(dir, "zotero.sqlite"))) return dir;
  }
  return null;
}

interface RawItemRow {
  itemID: number;
  key: string;
  libraryID: number;
  typeName: string;
  dateAdded: string;
  dateModified: string;
}

export class OfflineZoteroReader {
  readonly dataDir: string;
  private db: Database.Database;
  private tempDir: string | null = null;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    const dbPath = join(dataDir, "zotero.sqlite");
    if (!existsSync(dbPath)) {
      throw new Error(`zotero.sqlite not found in ${dataDir}`);
    }

    try {
      this.db = new Database(dbPath, { readonly: true, fileMustExist: true });
      // Quick probe to detect active write-locks
      this.db.prepare("SELECT 1 FROM items LIMIT 1").get();
    } catch {
      // If locked by a running Zotero instance, copy a clean temp snapshot
      const tmp = mkdtempSync(join(tmpdir(), "zp-sqlite-"));
      const snapPath = join(tmp, "zotero.sqlite");
      copyFileSync(dbPath, snapPath);
      for (const suffix of ["-wal", "-shm"]) {
        if (existsSync(dbPath + suffix)) {
          try { copyFileSync(dbPath + suffix, snapPath + suffix); } catch { /* ignore */ }
        }
      }
      this.tempDir = tmp;
      this.db = new Database(snapPath, { readonly: true, fileMustExist: true });
    }
  }

  close(): void {
    try { this.db.close(); } catch { /* ignore */ }
    if (this.tempDir) {
      try { rmSync(this.tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
      this.tempDir = null;
    }
  }

  // ── Internal helpers ──

  private getFields(itemID: number): Record<string, string> {
    const rows = this.db.prepare(`
      SELECT f.fieldName, v.value
      FROM itemData d
      JOIN fields f ON f.fieldID = d.fieldID
      JOIN itemDataValues v ON v.valueID = d.valueID
      WHERE d.itemID = ?
    `).all(itemID) as Array<{ fieldName: string; value: string }>;
    const map: Record<string, string> = {};
    for (const r of rows) map[r.fieldName] = r.value;
    return map;
  }

  private getCreators(itemID: number): string {
    const rows = this.db.prepare(`
      SELECT c.firstName, c.lastName
      FROM itemCreators ic
      JOIN creators c ON c.creatorID = ic.creatorID
      WHERE ic.itemID = ?
      ORDER BY ic.orderIndex ASC
    `).all(itemID) as Array<{ firstName?: string; lastName?: string }>;
    return rows
      .map((c) => [c.firstName, c.lastName].filter(Boolean).join(" ").trim())
      .filter(Boolean)
      .join(", ");
  }

  private getTags(itemID: number): string[] {
    const rows = this.db.prepare(`
      SELECT t.name
      FROM itemTags it
      JOIN tags t ON t.tagID = it.tagID
      WHERE it.itemID = ?
    `).all(itemID) as Array<{ name: string }>;
    return rows.map((r) => r.name);
  }

  private getChildNotes(parentItemID: number): Array<{ itemID: number; key: string; title: string; html: string; dateModified: string; tags: string[] }> {
    const rows = this.db.prepare(`
      SELECT i.itemID, i.key, i.dateModified, n.title, n.note
      FROM itemNotes n
      JOIN items i ON i.itemID = n.itemID
      WHERE n.parentItemID = ?
        AND i.itemID NOT IN (SELECT itemID FROM deletedItems)
    `).all(parentItemID) as Array<{ itemID: number; key: string; dateModified: string; title: string | null; note: string | null }>;

    return rows.map((r) => {
      const html = r.note || "";
      const derivedTitle = r.title || html.replace(/<[^>]+>/g, " ").trim().split("\n")[0]?.trim() || "";
      return {
        itemID: r.itemID,
        key: r.key,
        title: derivedTitle,
        html,
        dateModified: r.dateModified || "",
        tags: this.getTags(r.itemID),
      };
    });
  }

  private hasIndexNote(parentItemID: number): boolean {
    const notes = this.getChildNotes(parentItemID);
    return notes.some((n) => n.title.startsWith("[ZP-Index]") || n.tags.includes("Agent-Summary"));
  }

  private getAnnotationsForItem(parentItemID: number): AnnotationInfo[] {
    // Check if itemAnnotations table exists (Zotero 6/7)
    const hasTable = this.db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='itemAnnotations'",
    ).get();
    if (!hasTable) return [];

    const rows = this.db.prepare(`
      SELECT i.key, a.type, a.text, a.comment, a.color, a.pageLabel, a.sortIndex
      FROM itemAnnotations a
      JOIN items i ON i.itemID = a.itemID
      JOIN itemAttachments att ON att.itemID = a.parentItemID
      WHERE att.parentItemID = ?
        AND i.itemID NOT IN (SELECT itemID FROM deletedItems)
      ORDER BY a.sortIndex ASC
    `).all(parentItemID) as Array<{
      key: string; type: string | number; text: string | null; comment: string | null;
      color: string | null; pageLabel: string | null; sortIndex: string | null;
    }>;

    return rows.map((r) => ({
      key: r.key,
      type: String(r.type ?? "highlight"),
      text: r.text || "",
      comment: r.comment || "",
      color: r.color || "",
      page: r.pageLabel || "",
      sortIndex: r.sortIndex || "",
    }));
  }

  private findItemByKey(key: string): RawItemRow | null {
    const row = this.db.prepare(`
      SELECT i.itemID, i.key, i.libraryID, it.typeName, i.dateAdded, i.dateModified
      FROM items i
      JOIN itemTypes it ON it.itemTypeID = i.itemTypeID
      WHERE i.key = ?
        AND i.itemID NOT IN (SELECT itemID FROM deletedItems)
      LIMIT 1
    `).get(key) as RawItemRow | undefined;
    return row || null;
  }

  // ── Public SDK-compatible methods ──

  collections(): CollectionsListResult {
    const rows = this.db.prepare(`
      SELECT c.collectionID, c.key, c.collectionName, c.libraryID,
             p.key AS parentKey
      FROM collections c
      LEFT JOIN collections p ON p.collectionID = c.parentCollectionID
      ORDER BY c.collectionName ASC
    `).all() as Array<{
      collectionID: number; key: string; collectionName: string;
      libraryID: number; parentKey: string | null;
    }>;

    const collections: CollectionSummary[] = rows.map((c) => {
      const items = this.db.prepare(`
        SELECT i.itemID
        FROM collectionItems ci
        JOIN items i ON i.itemID = ci.itemID
        JOIN itemTypes it ON it.itemTypeID = i.itemTypeID
        WHERE ci.collectionID = ?
          AND it.typeName NOT IN ('attachment','note','annotation')
          AND i.itemID NOT IN (SELECT itemID FROM deletedItems)
      `).all(c.collectionID) as Array<{ itemID: number }>;

      let indexedCount = 0;
      for (const it of items) {
        if (this.hasIndexNote(it.itemID)) indexedCount++;
      }

      return {
        key: c.key,
        name: c.collectionName,
        libraryID: c.libraryID,
        libraryName: c.libraryID === 1 ? "My Library" : `Library ${c.libraryID}`,
        parentKey: c.parentKey,
        itemCount: items.length,
        indexedCount,
      };
    });

    return { count: collections.length, collections };
  }

  collection(key?: string): CollectionResult {
    if (!key) {
      return {
        collectionKey: "",
        collectionName: "",
        source: "offline-sqlite",
        itemCount: 0,
        items: [],
        error: "Collection key is required in offline mode. Run 'zp collection list' to find keys.",
      };
    }

    const col = this.db.prepare(
      "SELECT collectionID, key, collectionName FROM collections WHERE key = ? LIMIT 1",
    ).get(key) as { collectionID: number; key: string; collectionName: string } | undefined;

    if (!col) {
      return {
        collectionKey: key,
        collectionName: "",
        source: "offline-sqlite",
        itemCount: 0,
        items: [],
        error: `Collection not found: ${key}`,
      };
    }

    const rows = this.db.prepare(`
      SELECT i.itemID, i.key, it.typeName
      FROM collectionItems ci
      JOIN items i ON i.itemID = ci.itemID
      JOIN itemTypes it ON it.itemTypeID = i.itemTypeID
      WHERE ci.collectionID = ?
        AND it.typeName NOT IN ('attachment','note','annotation')
        AND i.itemID NOT IN (SELECT itemID FROM deletedItems)
      ORDER BY i.dateModified DESC
    `).all(col.collectionID) as Array<{ itemID: number; key: string; typeName: string }>;

    const items: CollectionItem[] = rows.map((r) => {
      const f = this.getFields(r.itemID);
      return {
        key: r.key,
        itemType: r.typeName,
        title: f.title || "Untitled",
        creators: this.getCreators(r.itemID),
        date: f.date || "",
        tags: this.getTags(r.itemID),
        hasIndex: this.hasIndexNote(r.itemID),
      };
    });

    return {
      collectionKey: col.key,
      collectionName: col.collectionName,
      source: "offline-sqlite",
      itemCount: items.length,
      items,
    };
  }

  librarySearch(opts: { query?: string; tag?: string; author?: string; limit?: number } = {}): LibrarySearchResult {
    const query = (opts.query || "").trim().toLowerCase();
    const tagFilter = (opts.tag || "").trim().toLowerCase();
    const authorFilter = (opts.author || "").trim().toLowerCase();
    const limit = Math.min(Math.max(opts.limit ?? 20, 1), 200);

    const rows = this.db.prepare(`
      SELECT i.itemID, i.key, it.typeName
      FROM items i
      JOIN itemTypes it ON it.itemTypeID = i.itemTypeID
      WHERE it.typeName NOT IN ('attachment','note','annotation')
        AND i.itemID NOT IN (SELECT itemID FROM deletedItems)
      ORDER BY i.dateModified DESC
    `).all() as Array<{ itemID: number; key: string; typeName: string }>;

    const items: LibrarySearchItem[] = [];
    for (const r of rows) {
      const f = this.getFields(r.itemID);
      const title = f.title || "Untitled";
      const creators = this.getCreators(r.itemID);
      const abstract = f.abstractNote || "";
      const tags = this.getTags(r.itemID);

      if (tagFilter && !tags.some((t) => t.toLowerCase().includes(tagFilter))) continue;
      if (authorFilter && !creators.toLowerCase().includes(authorFilter)) continue;
      if (query) {
        const hay = `${title}\n${creators}\n${abstract}\n${tags.join(" ")}`.toLowerCase();
        if (!hay.includes(query)) continue;
      }

      items.push({
        key: r.key,
        itemType: r.typeName,
        title,
        creators,
        date: f.date || "",
        doi: f.DOI || null,
        tags,
        hasIndex: this.hasIndexNote(r.itemID),
      });
      if (items.length >= limit) break;
    }

    return {
      query: opts.query || "",
      tag: opts.tag || null,
      author: opts.author || null,
      count: items.length,
      items,
    };
  }

  overview(key?: string): OverviewResult {
    if (!key) {
      return {
        meta: { key: "", title: "", creators: "", date: "", abstract: "", doi: "", url: "", tags: [], itemType: "" },
        totalPages: 0, outline: [], annotations: [], existingNotes: [],
        error: "Item key is required in offline mode (no active Zotero reader). Find keys via 'zp library search'.",
      };
    }

    const row = this.findItemByKey(key);
    if (!row) {
      return {
        meta: { key, title: "", creators: "", date: "", abstract: "", doi: "", url: "", tags: [], itemType: "" },
        totalPages: 0, outline: [], annotations: [], existingNotes: [],
        error: `Item not found: ${key}`,
      };
    }

    const f = this.getFields(row.itemID);
    const childNotes = this.getChildNotes(row.itemID);
    const existingNotes: ExistingNote[] = childNotes.map((n) => {
      const vMatch = n.title.match(/ v(\d+)$/);
      return {
        key: n.key,
        title: n.title,
        tags: n.tags,
        isAgentNote: n.tags.includes("Agent-Summary"),
        version: vMatch ? parseInt(vMatch[1], 10) : (n.title.startsWith("[ZP-Index]") ? 1 : undefined),
      };
    });

    return {
      meta: {
        key: row.key,
        title: f.title || "Untitled",
        creators: this.getCreators(row.itemID),
        date: f.date || "",
        abstract: f.abstractNote || "",
        doi: f.DOI || "",
        url: f.url || "",
        tags: this.getTags(row.itemID),
        itemType: row.typeName,
      },
      totalPages: 0,
      outline: [],
      annotations: this.getAnnotationsForItem(row.itemID),
      existingNotes,
    };
  }

  itemDetail(key: string): ItemDetailResult {
    const row = this.findItemByKey(key);
    if (!row) throw new Error(`Item not found: ${key}`);
    const f = this.getFields(row.itemID);

    const children: ItemChild[] = [];
    for (const n of this.getChildNotes(row.itemID)) {
      children.push({ key: n.key, type: "note", title: n.title, content: n.html.replace(/<[^>]+>/g, "").slice(0, 300) });
    }
    const atts = this.db.prepare(`
      SELECT i.key, a.contentType, a.path
      FROM itemAttachments a
      JOIN items i ON i.itemID = a.itemID
      WHERE a.parentItemID = ?
        AND i.itemID NOT IN (SELECT itemID FROM deletedItems)
    `).all(row.itemID) as Array<{ key: string; contentType: string | null; path: string | null }>;
    for (const a of atts) {
      children.push({ key: a.key, type: "attachment", title: a.path || a.key, contentType: a.contentType || undefined });
    }

    return {
      item: {
        key: row.key,
        itemType: row.typeName,
        title: f.title || "Untitled",
        creators: this.getCreators(row.itemID),
        date: f.date || "",
        abstract: f.abstractNote || null,
        doi: f.DOI || null,
        url: f.url || null,
        tags: this.getTags(row.itemID),
        dateAdded: row.dateAdded || "",
      },
      annotations: this.getAnnotationsForItem(row.itemID),
      children,
      relatedItems: [],
    };
  }

  pdfPath(key?: string): { itemKey: string; title: string; attachmentKey?: string; path: string | null; error?: string } {
    if (!key) {
      return { itemKey: "", title: "", path: null, error: "Item key is required in offline mode." };
    }
    const row = this.findItemByKey(key);
    if (!row) {
      return { itemKey: key, title: "", path: null, error: `Item not found: ${key}` };
    }
    const f = this.getFields(row.itemID);
    const title = f.title || "Untitled";

    const att = this.db.prepare(`
      SELECT i.key AS attKey, a.path
      FROM itemAttachments a
      JOIN items i ON i.itemID = a.itemID
      WHERE (a.parentItemID = ? OR a.itemID = ?)
        AND a.contentType = 'application/pdf'
        AND i.itemID NOT IN (SELECT itemID FROM deletedItems)
      LIMIT 1
    `).get(row.itemID, row.itemID) as { attKey: string; path: string | null } | undefined;

    if (!att) {
      return { itemKey: row.key, title, path: null, error: "No PDF attachment found" };
    }

    let resolved: string | null = null;
    if (att.path) {
      if (att.path.startsWith("storage:")) {
        const filename = att.path.slice("storage:".length);
        const candidate = join(this.dataDir, "storage", att.attKey, filename);
        resolved = existsSync(candidate) ? candidate : candidate;
      } else {
        resolved = att.path;
      }
    }

    return { itemKey: row.key, title, attachmentKey: att.attKey, path: resolved };
  }

  readNote(opts: { key?: string; prefix?: string; all?: boolean } = {}): ReadNoteResult {
    const prefix = opts.prefix || "[ZP-Index]";
    if (!opts.key) {
      throw new Error("Item key is required in offline mode.");
    }
    const row = this.findItemByKey(opts.key);
    if (!row) throw new Error(`Item not found: ${opts.key}`);
    const f = this.getFields(row.itemID);
    const title = f.title || "Untitled";

    const allNotes: ReadNoteEntry[] = [];
    for (const n of this.getChildNotes(row.itemID)) {
      if (!n.title.startsWith(prefix)) continue;
      const text = n.html.replace(/<[^>]+>/g, "");
      const vMatch = n.title.match(/ v(\d+)$/);
      const version = vMatch ? parseInt(vMatch[1], 10) : 1;
      const baseTitle = vMatch ? n.title.replace(/ v\d+$/, "") : n.title;
      allNotes.push({
        key: n.key,
        title: n.title,
        baseTitle,
        version,
        html: n.html,
        text,
        charCount: text.length,
        dateModified: n.dateModified,
        tags: n.tags,
      });
    }

    const latestMap: Record<string, ReadNoteEntry> = {};
    for (const n of allNotes) {
      if (!latestMap[n.baseTitle] || n.version > latestMap[n.baseTitle].version) {
        latestMap[n.baseTitle] = n;
      }
    }
    const notes = opts.all ? allNotes : Object.values(latestMap);
    notes.sort((a, b) => a.title.localeCompare(b.title));

    return {
      itemKey: row.key,
      title,
      prefix,
      totalVersions: allNotes.length,
      notes,
    };
  }
}
