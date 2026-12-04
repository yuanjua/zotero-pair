/**
 * zotero-pair SDK — typed client for Zotero interaction.
 *
 * Every method returns a strongly-typed result that serves as ground truth.
 * Talks to the addon's HTTP endpoints; read-only queries fall back to zotero.sqlite when
 * Zotero isn't running. `exec()` additionally needs the optional Debug Bridge addon (dev only).
 */
export { ZoteroBridge } from "./bridge.js";
export type { BridgeConfig, BridgeResponse } from "./bridge.js";
export { OfflineZoteroReader, findZoteroDataDir } from "./offline.js";
export {
  enqueuePendingWrite,
  listPendingWrites,
  flushPendingWrites,
  DEFAULT_OUTBOX_DIR,
  type PendingNotePayload,
  type PendingWriteEntry,
  type FlushReport,
} from "./outbox.js";
export type * from "./types.js";

import { ZoteroBridge, type BridgeConfig } from "./bridge.js";
import { OfflineZoteroReader, findZoteroDataDir } from "./offline.js";
import type {
  PingResult, ReaderState, ContextResult, ScreenshotResult,
  OverviewResult, ReadPagesResult, OutlineResult, PageTextResult,
  SearchResult, AnnotationsMapResult, ViewportResult, GraphResult,
  CollectionResult, CollectionsListResult, LibrarySearchResult,
  ItemDetailResult, ReadNoteResult, CapturePageResult,
  WriteResult, WriteNoteSpec, OkResult, EventsResult, TabMeta, TabsResult,
} from "./types.js";

const ZP = "/zotero-pair";

export class ZoteroPairClient {
  readonly bridge: ZoteroBridge;
  private base: string;

  constructor(config: BridgeConfig = {}) {
    this.bridge = new ZoteroBridge(config);
    this.base = ZP;
  }

  // ── Transport ──

  private async get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    const res = await this.bridge.get<T>(`${this.base}${path}`, params);
    if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`);
    return res.data;
  }

  private async post<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const res = await this.bridge.post<T>(`${this.base}${path}`, body);
    if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`);
    return res.data;
  }

  /** Run an online HTTP call, automatically falling back to read-only zotero.sqlite when Zotero is not running. */
  private async withOfflineFallback<T>(
    online: () => Promise<T>,
    offline: (reader: OfflineZoteroReader) => T,
  ): Promise<T> {
    try {
      return await online();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isConnErr = msg.includes("ECONNREFUSED") || msg.includes("fetch failed") || msg.includes("HTTP 0");
      if (!isConnErr) throw err;

      const dataDir = findZoteroDataDir();
      if (!dataDir) throw err;

      console.error(`[offline] Zotero not running — reading ${dataDir}/zotero.sqlite (read-only)`);
      const reader = new OfflineZoteroReader(dataDir);
      try {
        return offline(reader);
      } finally {
        reader.close();
      }
    }
  }

  /** Execute arbitrary JS in Zotero via the optional Debug Bridge addon (dev only) */
  async exec<T = unknown>(script: string): Promise<T> {
    const res = await this.bridge.execute<T>(script);
    if (!res.ok) throw new Error(res.error || `exec failed: ${res.status}`);
    return res.data;
  }

  // ── Connection ──

  async ping(): Promise<PingResult> {
    return this.get<PingResult>("/status");
  }

  // ── Focus (Perception) ──

  /** Current reader state: paper, page, selected text, open tabs */
  async focus(): Promise<ReaderState> {
    return this.get<ReaderState>("/reader");
  }

  /** Text around current viewport (before + current page + after) */
  async readAround(chars = 2000): Promise<ContextResult> {
    return this.get<ContextResult>("/context", { chars: String(chars) });
  }

  /** Viewport screenshot as data URL */
  async capture(opts: { force?: boolean; maxDim?: number } = {}): Promise<ScreenshotResult> {
    const p: Record<string, string> = {};
    if (opts.force) p.force = "true";
    if (opts.maxDim) p.maxDim = String(opts.maxDim);
    return this.get<ScreenshotResult>("/screenshot", p);
  }

  // ── Paper (Reading & Research) ──

  /** Paper metadata, outline, page count, existing notes, annotations */
  async overview(key?: string): Promise<OverviewResult> {
    return this.withOfflineFallback(
      () => {
        const p: Record<string, string> = {};
        if (key) p.key = key;
        return this.get<OverviewResult>("/ingest", p);
      },
      (r) => r.overview(key),
    );
  }

  /** Batch page text (max 8 pages per call) */
  async readPages(from: number, to: number, key?: string): Promise<ReadPagesResult> {
    const p: Record<string, string> = { from: String(from), to: String(to) };
    if (key) p.key = key;
    return this.get<ReadPagesResult>("/ingest-pages", p);
  }

  /**
   * Read ALL pages the live reader can see (auto-paginating in chunks of 8). PDF.js only keeps pages near
   * the viewport, so `notLoaded` lists the pages that came back empty — prefer the offline extractor for full text.
   */
  async readAllPages(key?: string): Promise<ReadPagesResult> {
    const ov = await this.overview(key);
    if (ov.error) throw new Error(ov.error);
    const allPages: ReadPagesResult["pages"] = [];
    const notLoaded = new Set<number>();
    for (let from = 1; from <= ov.totalPages; from += 8) {
      const to = Math.min(from + 7, ov.totalPages);
      const batch = await this.readPages(from, to, key);
      allPages.push(...batch.pages);
      for (const n of batch.notLoaded ?? []) notLoaded.add(n);
    }
    return {
      itemKey: ov.meta.key, from: 1, to: ov.totalPages,
      totalPages: ov.totalPages, hasMore: false, pages: allPages,
      notLoaded: notLoaded.size ? [...notLoaded].sort((a, b) => a - b) : undefined,
    };
  }

  /** PDF table of contents / bookmarks */
  async outline(): Promise<OutlineResult> {
    return this.get<OutlineResult>("/outline");
  }

  /** Single page text + optional layout detail */
  async pageText(page?: number, detail?: "lines" | "words"): Promise<PageTextResult> {
    const p: Record<string, string> = {};
    if (page) p.page = String(page);
    if (detail) p.detail = detail;
    return this.get<PageTextResult>("/pagetext", p);
  }

  /** Full-text search (silent — does NOT navigate) */
  async search(query: string, opts: { maxResults?: number; navigate?: boolean } = {}): Promise<SearchResult> {
    return this.post<SearchResult>("/search", {
      query, maxResults: opts.maxResults ?? 50, navigate: opts.navigate ?? false,
    });
  }

  /** Citation overlays on a page */
  async citations(page?: number): Promise<unknown> {
    const p: Record<string, string> = {};
    if (page) p.page = String(page);
    return this.get("/citations", p);
  }

  /** Annotations with PDF coordinates */
  async annotations(page?: number): Promise<AnnotationsMapResult> {
    const p: Record<string, string> = {};
    if (page) p.page = String(page);
    return this.get<AnnotationsMapResult>("/annotations-map", p);
  }

  /** Scroll offsets, scale, visible pages */
  async viewport(): Promise<ViewportResult> {
    return this.get<ViewportResult>("/viewport");
  }

  /** Related items + tags graph */
  async graph(key?: string): Promise<GraphResult> {
    const p: Record<string, string> = {};
    if (key) p.key = key;
    return this.get<GraphResult>("/graph", p);
  }

  /** Item metadata + children */
  async itemDetail(key: string): Promise<ItemDetailResult> {
    return this.withOfflineFallback(
      () => this.get<ItemDetailResult>("/item", { key }),
      (r) => r.itemDetail(key),
    );
  }

  /** Collection items */
  async collection(key?: string, source?: "sidebar" | "reader"): Promise<CollectionResult> {
    return this.withOfflineFallback(
      () => {
        const p: Record<string, string> = {};
        if (key) p.key = key;
        if (source) p.source = source;
        return this.get<CollectionResult>("/collection", p);
      },
      (r) => r.collection(key),
    );
  }

  /** List all collections across all libraries (no GUI selection required) */
  async collections(): Promise<CollectionsListResult> {
    return this.withOfflineFallback(
      () => this.get<CollectionsListResult>("/collections"),
      (r) => r.collections(),
    );
  }

  /** Search library items by metadata (title, creators, abstract, tags) */
  async librarySearch(opts: { query?: string; tag?: string; author?: string; limit?: number } = {}): Promise<LibrarySearchResult> {
    return this.withOfflineFallback(
      () => {
        const p: Record<string, string> = {};
        if (opts.query) p.query = opts.query;
        if (opts.tag) p.tag = opts.tag;
        if (opts.author) p.author = opts.author;
        if (opts.limit) p.limit = String(opts.limit);
        return this.get<LibrarySearchResult>("/library-search", p);
      },
      (r) => r.librarySearch(opts),
    );
  }

  /** Full library + reader state dump */
  async snapshot(maxItems = 20): Promise<unknown> {
    return this.get("/snapshot", { maxItems: String(maxItems) });
  }

  /** Read ZP-Index notes for a paper */
  async readNote(opts: { key?: string; prefix?: string; all?: boolean } = {}): Promise<ReadNoteResult> {
    return this.withOfflineFallback(
      () => {
        const p: Record<string, string> = {};
        if (opts.key) p.key = opts.key;
        if (opts.prefix) p.prefix = opts.prefix;
        if (opts.all) p.all = "true";
        return this.get<ReadNoteResult>("/read-note", p);
      },
      (r) => r.readNote(opts),
    );
  }

  /** Offscreen page capture */
  async capturePage(page: number, maxDim = 1200): Promise<CapturePageResult> {
    return this.get<CapturePageResult>("/capture-page", { page: String(page), maxDim: String(maxDim) });
  }

  /** Offscreen multi-page capture */
  async capturePages(pages: string, maxDim = 1200): Promise<CapturePageResult> {
    return this.get<CapturePageResult>("/capture-page", { pages, maxDim: String(maxDim) });
  }

  /** Events buffer */
  async events(since?: number): Promise<EventsResult> {
    const p: Record<string, string> = {};
    if (since) p.since = String(since);
    return this.get<EventsResult>("/events", p);
  }

  // ── Actions ──

  /** Navigate to page (1-indexed) */
  async jumpTo(page: number): Promise<OkResult> {
    return this.post<OkResult>("/navigate", { page });
  }

  /** Add annotation */
  async highlight(text: string, opts: { page?: number; comment?: string; color?: string; type?: string; rects?: number[][] } = {}): Promise<OkResult> {
    return this.post<OkResult>("/annotate", {
      text, comment: opts.comment ?? text,
      color: opts.color ?? "#ffd400", type: opts.type ?? "note",
      page: opts.page, rects: opts.rects,
    });
  }

  /** Write structured notes (Catalogue + Semantic Index) */
  async writeNotes(parentKey: string, notes: WriteNoteSpec[], opts: { prefix?: string; tag?: string } = {}): Promise<WriteResult> {
    return this.post<WriteResult>("/ingest-write", {
      parentKey, notes,
      prefix: opts.prefix ?? "[ZP-Index]",
      tag: opts.tag ?? "Agent-Summary",
    });
  }

  /** Toast notification in Zotero */
  async toast(message: string, headline = "Agent"): Promise<OkResult> {
    return this.post<OkResult>("/notify", { message, headline });
  }

  /** Signal skill completion */
  async done(message = "Done", skill = ""): Promise<OkResult> {
    return this.post<OkResult>("/skill-done", { message, skill });
  }

  /**
   * Tell the addon which custom note tabs exist (config order, labels, icons) so the reader toolbar can number
   * and decorate their buttons. Cosmetic: callers treat failure (Zotero closed) as non-fatal.
   */
  async setTabs(tabs: TabMeta[]): Promise<TabsResult> {
    return this.post<TabsResult>("/tabs", { tabs });
  }

  /** The custom-tab list the addon currently holds. */
  async getTabs(): Promise<TabsResult> {
    return this.get<TabsResult>("/tabs");
  }

  /** Switch to reader tab (0-based index) */
  async openTab(index: number): Promise<OkResult> {
    return this.post<OkResult>("/open-tab", { index });
  }

  /** Jump with visual pulse and text-scroll */
  async jump(page: number, opts: { target?: string; attach?: string; x?: string; y?: string; w?: string; h?: string } = {}): Promise<OkResult> {
    const p: Record<string, string> = { page: String(page) };
    if (opts.target) p.target = opts.target;
    if (opts.attach) p.attach = opts.attach;
    if (opts.x) p.x = opts.x;
    if (opts.y) p.y = opts.y;
    if (opts.w) p.w = opts.w;
    if (opts.h) p.h = opts.h;
    return this.get<OkResult>("/jump", p);
  }

  /** Get local filesystem path to a paper's PDF attachment */
  async pdfPath(key?: string): Promise<{ itemKey: string; title: string; attachmentKey?: string; path: string | null; error?: string }> {
    return this.withOfflineFallback(
      () => {
        const p: Record<string, string> = {};
        if (key) p.key = key;
        return this.get("/pdf-path", p);
      },
      (r) => r.pdfPath(key),
    );
  }

  // ── Raw transport (for CLI and flexible usage) ──

  /** Raw GET to any addon endpoint */
  async rawGet<T = Record<string, unknown>>(path: string, params: Record<string, string> = {}): Promise<T> {
    return this.get<T>(path, params);
  }

  /** Raw POST to any addon endpoint */
  async rawPost<T = Record<string, unknown>>(path: string, body: Record<string, unknown>): Promise<T> {
    return this.post<T>(path, body);
  }
}

export function createClient(config: BridgeConfig = {}): ZoteroPairClient {
  return new ZoteroPairClient(config);
}
