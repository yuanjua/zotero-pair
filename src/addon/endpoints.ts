import type { ZPContext, Params } from "./types.js";
import { parseParams } from "./helpers.js";

const ENDPOINT_PATHS = [
  "/zotero-pair/status", "/zotero-pair/reader", "/zotero-pair/snapshot",
  "/zotero-pair/item", "/zotero-pair/context", "/zotero-pair/events",
  "/zotero-pair/screenshot", "/zotero-pair/outline", "/zotero-pair/pagetext",
  "/zotero-pair/citations", "/zotero-pair/annotations-map", "/zotero-pair/viewport",
  "/zotero-pair/graph", "/zotero-pair/navigate", "/zotero-pair/annotate",
  "/zotero-pair/search", "/zotero-pair/notify",
  "/zotero-pair/ingest", "/zotero-pair/ingest-pages", "/zotero-pair/ingest-write",
  "/zotero-pair/skill-done", "/zotero-pair/jump", "/zotero-pair/collection",
  "/zotero-pair/collections", "/zotero-pair/library-search",
  "/zotero-pair/open-tab", "/zotero-pair/read-note",
  "/zotero-pair/capture-page", "/zotero-pair/pdf-path", "/zotero-pair/tabs",
] as const;

export function registerEndpoints(self: ZPContext): void {
  self._ep("/zotero-pair/status", ["GET"], function (this: ZPContext) {
    return this._json({
      plugin: "zotero-pair", version: this.version,
      zoteroVersion: Zotero.version, connected: true,
    });
  });

  self._ep("/zotero-pair/reader", ["GET"], async function (this: ZPContext) {
    return this._json(await this._getReaderState());
  });

  self._ep("/zotero-pair/snapshot", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    return this._json(await this._captureSnapshot(parseParams(req)));
  });

  self._ep("/zotero-pair/item", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    const params = parseParams(req);
    if (!params.key) return [400, "application/json", JSON.stringify({ error: "?key= required" })];
    return this._json(await this._getItemDetail(params.key));
  });

  self._ep("/zotero-pair/context", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    return this._json(await this._getContext(parseParams(req)));
  });

  // Events endpoint — returns buffered events newer than ?since= (epoch ms). It is a snapshot,
  // not a long-poll: clients such as `zp watch` poll it on an interval.
  self._ep("/zotero-pair/events", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    const params = parseParams(req);
    const since = params.since ? parseInt(params.since) : 0;
    const events = since
      ? this._eventBuffer.filter((e) => new Date(e.timestamp).getTime() > since)
      : this._eventBuffer.slice(-20);
    return this._json({ events, bufferSize: this._eventBuffer.length });
  });

  self._ep("/zotero-pair/screenshot", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    return this._json(await this._getScreenshot(parseParams(req)));
  });

  self._ep("/zotero-pair/outline", ["GET"], async function (this: ZPContext) {
    return this._json(await this._getOutline());
  });

  self._ep("/zotero-pair/pagetext", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    return this._json(await this._getPageText(parseParams(req)));
  });

  self._ep("/zotero-pair/citations", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    return this._json(await this._getCitations(parseParams(req)));
  });

  self._ep("/zotero-pair/annotations-map", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    return this._json(await this._getAnnotationsMap(parseParams(req)));
  });

  self._ep("/zotero-pair/navigate", ["POST"], async function (this: ZPContext, req: EndpointRequest) {
    const body = typeof req.data === "string" ? JSON.parse(req.data) : req.data;
    const reader = this._activeReader();
    if (!reader) return [400, "application/json", JSON.stringify({ error: "No active reader" })];
    await reader._initPromise;
    if (body.page !== undefined) {
      const pageIndex = parseInt(body.page) - 1;
      if (isNaN(pageIndex) || pageIndex < 0) return [400, "application/json", JSON.stringify({ error: "Invalid page number" })];
      if (body.position?.rects) {
        reader.navigate({ position: { pageIndex, rects: body.position.rects } });
      } else {
        reader.navigate({ pageIndex });
      }
      this._pushEvent("navigate", { page: pageIndex + 1 });
      return this._json({ ok: true, page: pageIndex + 1 });
    }
    return [400, "application/json", JSON.stringify({ error: "page required" })];
  });

  self._ep("/zotero-pair/annotate", ["POST"], async function (this: ZPContext, req: EndpointRequest) {
    const body = typeof req.data === "string" ? JSON.parse(req.data) : req.data;
    const reader = this._activeReader();
    if (!reader) return [400, "application/json", JSON.stringify({ error: "No active reader" })];
    await reader._initPromise;
    const att = Zotero.Items.get(reader.itemID) as ZoteroItem;
    if (!att) return [400, "application/json", JSON.stringify({ error: "No attachment" })];
    const pageIndex = body.page ? parseInt(body.page) - 1 : this._pageState().pageIndex;
    const annoKey = Zotero.DataObjectUtilities?.generateKey?.() || Zotero.Utilities?.generateObjectKey?.() || ("ZP" + Date.now().toString(36).toUpperCase());
    const sortIndex = String(pageIndex).padStart(5, "0") + "|000000|00000";
    const anno = {
      key: annoKey,
      type: body.type || "highlight",
      color: body.color || "#ffff00",
      pageLabel: String(pageIndex + 1),
      sortIndex,
      position: {
        pageIndex,
        rects: body.rects || [[100, 700, 300, 720]],
      },
      text: body.text || "",
      comment: body.comment || "",
    };
    const saved = await Zotero.Annotations.saveFromJSON(att, anno as unknown as Record<string, unknown>);
    this._pushEvent("annotate", { key: saved?.key || "", page: pageIndex + 1, type: anno.type });
    return this._json({ ok: true, key: saved?.key || null, page: pageIndex + 1 });
  });

  self._ep("/zotero-pair/search", ["POST"], async function (this: ZPContext, req: EndpointRequest) {
    const body = typeof req.data === "string" ? JSON.parse(req.data) : req.data;
    if (!body.query) return [400, "application/json", JSON.stringify({ error: "query required" })];
    return this._json(await this._searchPdf(body));
  });

  self._ep("/zotero-pair/viewport", ["GET"], async function (this: ZPContext) {
    return this._json(await this._getViewport());
  });

  self._ep("/zotero-pair/graph", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    return this._json(await this._getGraph(parseParams(req)));
  });

  self._ep("/zotero-pair/notify", ["POST"], async function (this: ZPContext, req: EndpointRequest) {
    const body = typeof req.data === "string" ? JSON.parse(req.data) : req.data;
    return this._json(this._showNotification(body));
  });

  // Custom note tabs for the reader toolbar. The CLI owns config.json and pushes the list here, so the addon can
  // number the buttons in configured order and show their icons without reading any file itself.
  self._ep("/zotero-pair/tabs", ["GET", "POST"], async function (this: ZPContext, req: EndpointRequest) {
    if (req.method !== "POST") return this._json({ tabs: this._getTabs() });
    const body = typeof req.data === "string" ? JSON.parse(req.data) : req.data;
    if (!body || !Array.isArray((body as { tabs?: unknown }).tabs)) {
      return [400, "application/json", JSON.stringify({ error: "Body must be {\"tabs\": [{id, label, icon?}, ...]}" })];
    }
    const tabs = this._setTabs((body as { tabs: unknown }).tabs);
    return this._json({ ok: true, count: tabs.length, tabs });
  });

  self._ep("/zotero-pair/open-tab", ["POST"], async function (this: ZPContext, req: EndpointRequest) {
    const body = typeof req.data === "string" ? JSON.parse(req.data) : req.data;
    const win = Zotero.getMainWindow();
    if (!win?.Zotero_Tabs) return [400, "application/json", JSON.stringify({ error: "No tabs available" })];
    const readerTabs = win.Zotero_Tabs._tabs.filter((t: ZoteroTab) =>
      t.type === "reader" || t.type === "reader-unloaded",
    );
    let target: ZoteroTab | null = null;
    if (body.index !== undefined) {
      const idx = parseInt(body.index);
      if (idx >= 0 && idx < readerTabs.length) target = readerTabs[idx];
    } else if (body.tabId) {
      target = readerTabs.find((t: ZoteroTab) => t.id === body.tabId) || null;
    }
    if (!target) return [400, "application/json", JSON.stringify({ error: "Tab not found. Use index (0-based) or tabId." })];
    win.Zotero_Tabs.select(target.id);
    this._pushEvent("tab-switch", { tabId: target.id, title: target.title || "" });
    return this._json({ ok: true, tabId: target.id, title: target.title || "" });
  });

  self._ep("/zotero-pair/read-note", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    const params = parseParams(req);
    const key = params.key;
    let parent: ZoteroItem | null = null;
    if (key) {
      for (const lib of Zotero.Libraries.getAll()) {
        const item = Zotero.Items.getByLibraryAndKey(lib.libraryID, key);
        if (item) { parent = item as ZoteroItem; break; }
      }
    } else {
      const reader = this._activeReader();
      if (reader) {
        await reader._initPromise;
        const att = Zotero.Items.get(reader.itemID) as ZoteroItem;
        parent = att?.parentItem || att;
      }
    }
    if (!parent) return [400, "application/json", JSON.stringify({ error: "No item found" })];
    const prefix = params.prefix || "[ZP-Index]";
    const allNotes: Array<Record<string, unknown>> = [];
    try {
      for (const nid of parent.getNotes()) {
        const n = Zotero.Items.get(nid) as ZoteroItem;
        if (!n) continue;
        const title = n.getNoteTitle() || "";
        if (!title.startsWith(prefix)) continue;
        const html = n.getNote() || "";
        const text = html.replace(/<[^>]+>/g, "");
        const vMatch = title.match(/ v(\d+)$/);
        const version = vMatch ? parseInt(vMatch[1]) : 1;
        const baseTitle = vMatch ? title.replace(/ v\d+$/, "") : title;
        const tags = n.getTags().map((t) => t.tag);
        allNotes.push({ key: n.key, title, baseTitle, version, html, text, charCount: text.length, dateModified: n.dateModified, tags });
      }
    } catch (_) {}
    const latestMap: Record<string, Record<string, unknown>> = {};
    for (const n of allNotes) {
      const bt = n.baseTitle as string;
      if (!latestMap[bt] || (n.version as number) > (latestMap[bt].version as number)) latestMap[bt] = n;
    }
    const showAll = params.all === "true";
    const notes = showAll ? allNotes : Object.values(latestMap);
    notes.sort((a, b) => (a.title as string).localeCompare(b.title as string));
    const totalVersions = allNotes.length;
    return this._json({ itemKey: parent.key, title: parent.getField("title") || "Untitled", prefix, totalVersions, notes });
  });

  self._ep("/zotero-pair/capture-page", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    return this._json(await this._capturePageOffscreen(parseParams(req)));
  });

  self._ep("/zotero-pair/ingest", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    return this._json(await this._ingestRead(parseParams(req)));
  });

  self._ep("/zotero-pair/ingest-pages", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    return this._json(await this._ingestPages(parseParams(req)));
  });

  self._ep("/zotero-pair/skill-done", ["POST"], async function (this: ZPContext, req: EndpointRequest) {
    const body = typeof req.data === "string" ? JSON.parse(req.data) : req.data;
    this.skillDone(body.message || "Done");
    return this._json({ ok: true, message: body.message || "Done" });
  });

  self._ep("/zotero-pair/jump", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    const params = parseParams(req);
    const page = parseInt(params.page || "1");
    if (isNaN(page) || page < 1) return [400, "application/json", JSON.stringify({ error: "Invalid page" })];
    const jump = {
      page,
      target: params.target || "",
      attach: params.attach || "",
      x: params.x || "",
      y: params.y || "",
      w: params.w || "",
      h: params.h || "",
    };
    this._executeJump(jump);
    return this._json({ ok: true, jumped: jump });
  });

  self._ep("/zotero-pair/collection", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    return this._json(await this._getCollectionDetail(parseParams(req)));
  });

  self._ep("/zotero-pair/collections", ["GET"], async function (this: ZPContext) {
    return this._json(await this._listCollections());
  });

  self._ep("/zotero-pair/library-search", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    return this._json(await this._searchLibrary(parseParams(req)));
  });

  self._ep("/zotero-pair/pdf-path", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    const params = parseParams(req);
    const key = params.key;
    let parent: ZoteroItem | null = null;
    if (key) {
      for (const lib of Zotero.Libraries.getAll()) {
        const item = Zotero.Items.getByLibraryAndKey(lib.libraryID, key);
        if (item) { parent = item as ZoteroItem; break; }
      }
    } else {
      const reader = this._activeReader();
      if (reader) {
        await reader._initPromise;
        const att = Zotero.Items.get(reader.itemID) as ZoteroItem;
        parent = att?.parentItem || att;
      }
    }
    if (!parent) return [400, "application/json", JSON.stringify({ error: "No item found" })];
    let att: ZoteroItem | null = null;
    if (parent.isRegularItem()) {
      const pdfs = (Zotero.Items.get(parent.getAttachments()) as ZoteroItem[]).filter((a) => a.attachmentContentType === "application/pdf");
      att = pdfs[0] || null;
    } else if (parent.isAttachment()) { att = parent; parent = att.parentItem || att; }
    if (!att) return this._json({ error: "No PDF attachment found", itemKey: parent.key });
    let path: string | null = null;
    try { path = await att.getFilePathAsync(); } catch (_) {}
    if (!path) try { path = att.getFilePath(); } catch (_) {}
    return this._json({
      itemKey: parent.key, title: parent.getField("title") || "Untitled",
      attachmentKey: att.key, path: path || null,
      contentType: att.attachmentContentType || null,
    });
  });

  self._ep("/zotero-pair/ingest-write", ["POST"], async function (this: ZPContext, req: EndpointRequest) {
    const body = typeof req.data === "string" ? JSON.parse(req.data) : req.data;
    return this._json(await this._ingestWrite(body));
  });
}

export function unregisterEndpoints(): void {
  for (const path of ENDPOINT_PATHS) {
    delete Zotero.Server.Endpoints[path];
  }
}
