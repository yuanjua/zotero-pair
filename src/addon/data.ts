import type { ZPContext, Params } from "./types.js";
import {
  fmtCreators, flattenOutline,
  buildWordsFromChars, buildLinesFromWords, buildSearchableText, findMatchRects,
} from "./helpers.js";

export async function captureSnapshot(self: ZPContext, params: Params): Promise<unknown> {
  const maxItems = parseInt(params.maxItems || "20");
  const fullTextChars = parseInt(params.fullTextChars || "3000");
  const reader = await self._getReaderState();
  let library = "", collection = null as string | null, collectionKey = null as string | null;
  try {
    const zp = Zotero.getActiveZoteroPane();
    if (zp) {
      const sc = zp.getSelectedCollection();
      if (sc) { collection = sc.name; collectionKey = sc.key; library = sc.library?.name || "My Library"; }
      else library = "My Library";
    }
  } catch (_) {}
  let selectedItems: unknown[] = [];
  try {
    const zp = Zotero.getActiveZoteroPane();
    if (zp) selectedItems = zp.getSelectedItems().filter((i) => i.isRegularItem()).map((i) => self._itemView(i));
  } catch (_) {}
  let visibleItems: unknown[] = [];
  if (collectionKey) {
    try {
      const sc = Zotero.getActiveZoteroPane()?.getSelectedCollection();
      if (sc) {
        const rows = await Zotero.DB.queryAsync(
          "SELECT itemID FROM collectionItems JOIN items USING (itemID) JOIN itemTypes USING (itemTypeID) WHERE collectionID = ? AND typeName NOT IN ('attachment','note','annotation') ORDER BY dateAdded DESC LIMIT ?",
          [sc.id, maxItems],
        );
        if (rows.length) {
          const items = await Zotero.Items.getAsync(rows.map((r) => r.itemID as number));
          visibleItems = items.filter(Boolean).map((i) => self._itemView(i as ZoteroItem));
        }
      }
    } catch (_) {
      try {
        const sc = Zotero.getActiveZoteroPane()?.getSelectedCollection();
        if (sc) {
          const items = await sc.getChildItems();
          visibleItems = (items as ZoteroItem[]).filter((i) => i.isRegularItem()).slice(0, maxItems).map((i) => self._itemView(i));
        }
      } catch (_) {}
    }
  }
  let annotations: unknown[] = [], fullTextExcerpt = null;
  const focusKey = (reader as Record<string, unknown>).active ? (reader as Record<string, unknown>).itemKey as string : (selectedItems[0] as Record<string, unknown>)?.key as string;
  if (focusKey) {
    try {
      const item = Zotero.Items.getByLibraryAndKey(1, focusKey);
      if (item) {
        annotations = await self._getAnnotations(item);
        fullTextExcerpt = await self._getFullText(item, fullTextChars);
      }
    } catch (_) {}
  }
  return { timestamp: new Date().toISOString(), plugin: "zotero-pair", library, collection, collectionKey, reader, selectedItems, visibleItems, annotations, fullTextExcerpt };
}

export async function getItemDetail(self: ZPContext, key: string): Promise<unknown> {
  const item = Zotero.Items.getByLibraryAndKey(1, key);
  if (!item) throw new Error("Item not found: " + key);
  const view = self._itemView(item);
  const annotations = await self._getAnnotations(item);
  const fullText = await self._getFullText(item, 50000);
  const children: unknown[] = [];
  if (item.isRegularItem()) {
    for (const att of Zotero.Items.get(item.getAttachments()) as ZoteroItem[]) {
      children.push({ key: att.key, type: att.itemType, title: att.getField("title") || att.attachmentFilename || "Untitled", contentType: att.attachmentContentType || null });
    }
    for (const note of Zotero.Items.get(item.getNotes()) as ZoteroItem[]) {
      children.push({ key: note.key, type: "note", content: (note.getNote() || "").substring(0, 500).replace(/<[^>]+>/g, "") });
    }
  }
  let relatedItems: unknown[] = [];
  try {
    for (const rk of item.relatedItems || []) {
      const ri = Zotero.Items.getByLibraryAndKey(item.libraryID, rk);
      if (ri?.isRegularItem()) relatedItems.push({ key: ri.key, title: ri.getField("title") || "Untitled", creators: fmtCreators(ri.getCreators()), date: ri.getField("date") || "" });
    }
  } catch (_) {}
  return { item: view, annotations, fullText, children, relatedItems };
}

export async function getContext(self: ZPContext, params: Params): Promise<unknown> {
  const neighborChars = parseInt(params.chars || "2000");
  const ri = await self._readerInternals();
  if (!ri) return { active: false };
  const att = Zotero.Items.get(ri.reader.itemID) as ZoteroItem;
  if (!att) return { active: false };
  const parent = att.parentItem || att;
  const ps = self._pageState();
  const pdfPages = ri.pv._pdfPages || {};

  function extractPageText(pageIdx: number): string {
    const page = pdfPages[pageIdx];
    if (!page?.chars?.length) return "";
    const chars = page.chars;
    let text = "";
    for (let i = 0; i < chars.length; i++) {
      text += chars[i].c;
      if (chars[i].wordBreakAfter && i < chars.length - 1) text += " ";
    }
    return text.trim();
  }

  const currentText = extractPageText(ps.pageIndex);
  if (!currentText) {
    const cacheFile = Zotero.Fulltext.getItemCacheFile(att);
    if (!cacheFile || !(await IOUtils.exists(cacheFile.path))) return { active: true, itemKey: parent.key, context: null, reason: "No fulltext indexed" };
    const fullText = await IOUtils.readUTF8(cacheFile.path);
    if (!fullText) return { active: true, itemKey: parent.key, context: null, reason: "Empty cache" };
    const cpp = Math.floor(fullText.length / ps.totalPages);
    const pageStart = Math.max(0, ps.pageIndex * cpp);
    const pageEnd = Math.min(fullText.length, (ps.pageIndex + 1) * cpp);
    const start = Math.max(0, pageStart - neighborChars);
    const end = Math.min(fullText.length, pageEnd + neighborChars);
    return {
      active: true, itemKey: parent.key, title: parent.getField("title") || "Untitled",
      page: ps.pageIndex + 1, totalPages: ps.totalPages, selectedText: null,
      context: fullText.substring(start, end),
    };
  }

  let beforeText = "", afterText = "";
  if (neighborChars > 0) {
    for (let pi = ps.pageIndex - 1; pi >= 0 && beforeText.length < neighborChars; pi--) {
      const pt = extractPageText(pi);
      if (pt) beforeText = pt + "\n" + beforeText;
    }
    if (beforeText.length > neighborChars) beforeText = beforeText.slice(-neighborChars);
    for (let pi = ps.pageIndex + 1; pi < ps.totalPages && afterText.length < neighborChars; pi++) {
      const pt = extractPageText(pi);
      if (pt) afterText = afterText + "\n" + pt;
    }
    if (afterText.length > neighborChars) afterText = afterText.substring(0, neighborChars);
  }

  const context = (beforeText ? beforeText + "\n" : "") + currentText + (afterText ? "\n" + afterText : "");
  let selectedText = "";
  try { if (typeof ri.reader.getSelectedText === "function") selectedText = ri.reader.getSelectedText() || ""; } catch (_) {}
  const pk = parent.key + ":" + (ps.pageIndex + 1);
  let dwellMs = self._dwellMap[pk] || 0;
  if (self._dwellCurrent?.itemKey === parent.key && self._dwellCurrent?.page === ps.pageIndex + 1) dwellMs += Date.now() - self._dwellCurrent.since;
  return {
    active: true, itemKey: parent.key, title: parent.getField("title") || "Untitled",
    page: ps.pageIndex + 1, totalPages: ps.totalPages, selectedText: selectedText || null,
    context,
    attention: { dwellMs, visitCount: self._pageVisitCount[pk] || 0 },
  };
}

export async function getScreenshot(self: ZPContext, params: Params): Promise<unknown> {
  const ri = await self._readerInternals();
  if (!ri) return { active: false };
  const att = Zotero.Items.get(ri.reader.itemID) as ZoteroItem;
  const parent = att?.parentItem || att;
  const ps = self._pageState();
  const currentHash = (parent?.key || "") + ":" + (ps.pageIndex + 1);
  if (!params.force && self._lastScreenshotCache?.hash === currentHash && self._lastScreenshotCache?.image) {
    return { active: true, itemKey: parent?.key || "", title: parent?.getField?.("title") || "Untitled", page: ps.pageIndex + 1, hasImage: true, cached: true, image: self._lastScreenshotCache.image };
  }
  let dataUrl: string | null = null;
  try {
    const innerFrame = ri.iw.document.querySelector("iframe") as HTMLIFrameElement | null;
    const doc = innerFrame?.contentDocument || (innerFrame as unknown as { contentWindow?: { document?: Document } })?.contentWindow?.document || ri.iw.document;
    const pageNum = ps.pageIndex + 1;
    let canvas = doc.querySelector('.page[data-page-number="' + pageNum + '"] canvas') as HTMLCanvasElement | null;
    if (!canvas) {
      let maxA = 0;
      for (const c of doc.querySelectorAll("canvas")) { const a = (c as HTMLCanvasElement).width * (c as HTMLCanvasElement).height; if (a > maxA) { maxA = a; canvas = c as HTMLCanvasElement; } }
    }
    if (canvas && canvas.width > 10) {
      const maxDim = parseInt(params.maxDim || "1200");
      const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
      if (scale < 1) {
        const tmp = doc.createElement("canvas") as HTMLCanvasElement;
        tmp.width = Math.round(canvas.width * scale);
        tmp.height = Math.round(canvas.height * scale);
        tmp.getContext("2d")!.drawImage(canvas, 0, 0, tmp.width, tmp.height);
        dataUrl = tmp.toDataURL("image/png");
      } else {
        dataUrl = canvas.toDataURL("image/png");
      }
    }
  } catch (_) {}
  if (dataUrl) self._lastScreenshotCache = { hash: currentHash, image: dataUrl };
  return { active: true, itemKey: parent?.key || "", title: parent?.getField?.("title") || "Untitled", page: ps.pageIndex + 1, hasImage: !!dataUrl, cached: false, image: dataUrl };
}

export async function getOutline(self: ZPContext): Promise<unknown> {
  const ri = await self._readerInternals();
  if (!ri) return { active: false };
  const att = Zotero.Items.get(ri.reader.itemID) as ZoteroItem;
  const parent = att?.parentItem || att;
  const ps = self._pageState();
  return { active: true, itemKey: parent.key, title: parent.getField("title") || "Untitled", currentPage: ps.pageIndex + 1, totalPages: ps.totalPages, outline: flattenOutline(ri.pv._outline, 0) };
}

export async function getPageText(self: ZPContext, params: Params): Promise<unknown> {
  const ri = await self._readerInternals();
  if (!ri) return { active: false };
  const att = Zotero.Items.get(ri.reader.itemID) as ZoteroItem;
  const parent = att?.parentItem || att;
  const ps = self._pageState();
  const targetPage = params.page ? parseInt(params.page) - 1 : ps.pageIndex;
  const pdfPage = ri.pv._pdfPages?.[targetPage];
  if (!pdfPage) return { active: true, page: targetPage + 1, error: "Page not loaded" };
  const chars = pdfPage.chars || [];
  const words = buildWordsFromChars(chars as PdfChar[]);
  const lines = buildLinesFromWords(words);
  return {
    active: true, itemKey: parent.key, page: targetPage + 1, totalPages: ps.totalPages,
    viewBox: pdfPage.viewBox || [0, 0, 612, 792],
    charCount: chars.length, wordCount: words.length, lineCount: lines.length,
    text: lines.map((l) => l.text).join("\n"),
    lines: params.detail === "lines" ? lines : undefined,
    words: params.detail === "words" ? words : undefined,
  };
}

export async function getCitations(self: ZPContext, params: Params): Promise<unknown> {
  const ri = await self._readerInternals();
  if (!ri) return { active: false };
  const att = Zotero.Items.get(ri.reader.itemID) as ZoteroItem;
  const parent = att?.parentItem || att;
  const ps = self._pageState();
  const targetPage = params.page !== undefined ? parseInt(params.page) - 1 : null;
  const pdfPages = ri.pv._pdfPages || {};
  const citations: unknown[] = [];
  const processPage = (pageIdx: number) => {
    const page = pdfPages[pageIdx];
    if (!page?.overlays) return;
    for (const k of Object.keys(page.overlays)) {
      const o = page.overlays[k];
      if (o.type !== "citation") continue;
      const wordText = (o.word || []).map((c: { c?: string }) => c.c || "").join("");
      citations.push({
        page: pageIdx + 1, text: wordText, rect: o.position?.rects?.[0] || null, rects: o.position?.rects || [],
        references: (o.references || []).map((ref: { key?: string; title?: string; doi?: string; url?: string }) => {
          const out: Record<string, string> = { text: wordText };
          if (ref.key) out.zoteroKey = ref.key;
          if (ref.title) out.title = ref.title;
          if (ref.doi) out.doi = ref.doi;
          if (ref.url) out.url = ref.url;
          return out;
        }),
      });
    }
  };
  if (targetPage !== null) processPage(targetPage);
  else for (const k of Object.keys(pdfPages)) processPage(parseInt(k));
  return { active: true, itemKey: parent.key, title: parent.getField("title") || "Untitled", totalPages: ps.totalPages, citationCount: citations.length, citations };
}

export async function getAnnotationsMap(self: ZPContext, params: Params): Promise<unknown> {
  const ri = await self._readerInternals();
  if (!ri) return { active: false };
  const att = Zotero.Items.get(ri.reader.itemID) as ZoteroItem;
  const parent = att?.parentItem || att;
  const ps = self._pageState();
  const annos = ri.pv._annotations || [];
  const targetPage = params.page !== undefined ? parseInt(params.page) - 1 : null;
  const mapped = annos.filter((a: InternalAnnotation) => targetPage === null || a.position?.pageIndex === targetPage).map((a: InternalAnnotation) => ({
    id: a.id || "", type: a.type || "", color: a.color || "",
    text: (a.text || "").substring(0, 500), comment: (a.comment || "").substring(0, 500),
    page: ((a.position?.pageIndex ?? -1) + 1), pageLabel: a.pageLabel || "",
    position: a.position || null, tags: a.tags || [], dateModified: a.dateModified || "",
  }));
  return { active: true, itemKey: parent.key, currentPage: ps.pageIndex + 1, totalPages: ps.totalPages, annotationCount: mapped.length, annotations: mapped };
}

export async function searchPdf(self: ZPContext, params: { query: string; maxResults?: string; navigate?: boolean }): Promise<unknown> {
  const ri = await self._readerInternals();
  if (!ri) return { active: false };
  const att = Zotero.Items.get(ri.reader.itemID) as ZoteroItem;
  const parent = att?.parentItem || att;
  const maxResults = parseInt(String(params.maxResults || "50"));
  const pdfPages = ri.pv._pdfPages || {};
  const allMatches: Array<{ page: number; text: string; context: string; rect: number[]; charIndex: number }> = [];
  const pageKeys = Object.keys(pdfPages).map(Number).sort((a, b) => a - b);
  for (const pi of pageKeys) {
    if (allMatches.length >= maxResults) break;
    const chars = pdfPages[pi]?.chars;
    if (!chars?.length) continue;
    const { text, textToChar } = buildSearchableText(chars as Array<{ c: string; wordBreakAfter?: boolean }>);
    const matches = findMatchRects(chars as PdfChar[], textToChar, text, params.query, maxResults - allMatches.length);
    for (const m of matches) { m.page = pi + 1; allMatches.push(m); }
  }
  if (params.navigate !== false && allMatches.length > 0) {
    ri.reader.navigate({ pageIndex: allMatches[0].page - 1 });
    self._pushEvent("search-navigate", { query: params.query, page: allMatches[0].page, matchCount: allMatches.length });
  }
  self._pushEvent("search", { query: params.query, matchCount: allMatches.length });
  return { active: true, itemKey: parent.key, title: parent.getField("title") || "Untitled", query: params.query, matchCount: allMatches.length, matches: allMatches };
}

export async function getViewport(self: ZPContext): Promise<unknown> {
  const ri = await self._readerInternals();
  if (!ri) return { active: false };
  const att = Zotero.Items.get(ri.reader.itemID) as ZoteroItem;
  const parent = att?.parentItem || att;
  const ps = self._pageState();
  let scrollInfo = null;
  try {
    const innerFrame = ri.iw.document.querySelector("iframe") as HTMLIFrameElement | null;
    const innerDoc = innerFrame?.contentDocument || (innerFrame as unknown as { contentWindow?: { document?: Document } })?.contentWindow?.document;
    if (innerDoc) {
      const vc = innerDoc.getElementById("viewerContainer");
      if (vc) scrollInfo = { scrollTop: vc.scrollTop, scrollHeight: vc.scrollHeight, clientHeight: vc.clientHeight, scrollLeft: vc.scrollLeft, scrollWidth: vc.scrollWidth, clientWidth: vc.clientWidth, scrollPercent: Math.round((vc.scrollTop / (vc.scrollHeight - vc.clientHeight)) * 100) };
    }
  } catch (_) {}
  let visiblePages: unknown[] = [];
  try {
    const pdfViewer = ri.pv.pdfViewer || ri.pv._pdfViewer;
    const vp = pdfViewer?._getVisiblePages?.() || pdfViewer?.getVisiblePages?.();
    if (vp?.views) visiblePages = vp.views.map((v: { id: number; percent?: number }) => ({ pageIndex: v.id - 1, visiblePercent: Math.round(v.percent || 0) }));
  } catch (_) {}
  return { active: true, itemKey: parent.key, currentPage: ps.pageIndex + 1, totalPages: ps.totalPages, viewState: ri.pv._viewState || null, scroll: scrollInfo, visiblePages };
}

export async function getGraph(self: ZPContext, params: Params): Promise<unknown> {
  const key = params.key;
  let item: ZoteroItem | null = null;
  if (key) {
    item = Zotero.Items.getByLibraryAndKey(1, key);
  } else {
    const reader = self._activeReader();
    if (reader) { const att = Zotero.Items.get(reader.itemID) as ZoteroItem; item = att?.parentItem || att; }
  }
  if (!item?.isRegularItem?.()) return { error: "No regular item found" };
  const related: unknown[] = [];
  try { for (const rk of item.relatedItems || []) { const ri = Zotero.Items.getByLibraryAndKey(item.libraryID, rk); if (ri?.isRegularItem()) related.push({ key: ri.key, title: ri.getField("title") || "Untitled", creators: fmtCreators(ri.getCreators()), date: ri.getField("date") || "" }); } } catch (_) {}
  const tags = item.getTags().map((t) => t.tag);
  let tagSiblings: unknown[] = [];
  if (tags.length) {
    try {
      const ph = tags.map(() => "?").join(",");
      const rows = await Zotero.DB.queryAsync("SELECT DISTINCT it.itemID FROM itemTags it JOIN tags t ON it.tagID = t.tagID WHERE t.name IN (" + ph + ") AND it.itemID != ? LIMIT 20", [...tags, item.id]);
      for (const row of rows) {
        try { const si = Zotero.Items.get(row.itemID as number) as ZoteroItem; if (si?.isRegularItem()) tagSiblings.push({ key: si.key, title: si.getField("title") || "Untitled", sharedTags: si.getTags().map((t) => t.tag).filter((t) => tags.includes(t)) }); } catch (_) {}
      }
    } catch (_) {}
  }
  let collections: unknown[] = [];
  try { for (const cid of item.getCollections()) { const col = Zotero.Collections.get(cid); if (col) collections.push({ key: col.key, name: col.name }); } } catch (_) {}
  let totalDwell = 0, pagesVisited = 0;
  for (const k of Object.keys(self._dwellMap)) { if (k.startsWith(item.key + ":")) { totalDwell += self._dwellMap[k]; pagesVisited++; } }
  return { itemKey: item.key, title: item.getField("title") || "Untitled", tags, related, tagSiblings, collections, history: { dateAdded: item.dateAdded, dateModified: item.dateModified, totalDwellMs: totalDwell, pagesVisited } };
}

export async function getCollectionDetail(self: ZPContext, params: Params): Promise<unknown> {
  let col: ZoteroCollection | null = null;
  const source = params.source || "";
  if (params.key) col = Zotero.Collections.getByLibraryAndKey(1, params.key) || Zotero.Collections.get(params.key as unknown as number);
  if (!col && source !== "reader") try { col = Zotero.getActiveZoteroPane()?.getSelectedCollection() || null; } catch (_) {}
  if (!col && source !== "sidebar") {
    const reader = self._activeReader();
    if (reader) { await reader._initPromise; const att = Zotero.Items.get(reader.itemID) as ZoteroItem; const parent = att?.parentItem || att; if (parent) { const cids = parent.getCollections(); if (cids?.length) col = Zotero.Collections.get(cids[0]); } }
  }
  if (!col) return { error: "No active collection. Select one in the sidebar, or pass --key." };
  let items: ZoteroItem[] = [];
  try { items = await col.getChildItems() as ZoteroItem[]; } catch (_) { try { items = col.getChildItems() as ZoteroItem[]; } catch (_) {} }
  const regularItems = (items || []).filter((i) => i && typeof i.isRegularItem === "function" && i.isRegularItem());
  const itemViews = [];
  for (const item of regularItems) {
    let hasIndex = false;
    try { for (const nid of item.getNotes()) { const n = Zotero.Items.get(nid) as ZoteroItem; if (n?.getNoteTitle?.()?.startsWith("[ZP-Index]")) { hasIndex = true; break; } } } catch (_) {}
    const itemCols = item.getCollections().map((cid) => { const c = Zotero.Collections.get(cid); return c ? { key: c.key, name: c.name } : null; }).filter(Boolean);
    itemViews.push({ key: item.key, itemType: item.itemType, title: item.getField("title") || "Untitled", creators: fmtCreators(item.getCreators()), date: item.getField("date") || "", tags: item.getTags().map((t) => t.tag), hasIndex, collections: itemCols });
  }
  return { collectionKey: col.key, collectionName: col.name, source: params.key ? "explicit" : (col === (Zotero.getActiveZoteroPane()?.getSelectedCollection?.() || null) ? "sidebar" : "reader"), itemCount: itemViews.length, items: itemViews };
}

export async function ingestRead(self: ZPContext, params: Params): Promise<unknown> {
  const key = params.key;
  let att: ZoteroItem | null = null, parent: ZoteroItem | null = null;
  if (key) {
    parent = Zotero.Items.getByLibraryAndKey(1, key);
    if (!parent) return { error: "Item not found: " + key };
    if (parent.isRegularItem()) {
      const pdfs = (Zotero.Items.get(parent.getAttachments()) as ZoteroItem[]).filter((a) => a.attachmentContentType === "application/pdf");
      att = pdfs[0] || null;
    } else if (parent.isAttachment()) { att = parent; parent = att.parentItem || att; }
  } else {
    const reader = self._activeReader();
    if (!reader) return { error: "No active reader and no ?key= provided" };
    await reader._initPromise;
    att = Zotero.Items.get(reader.itemID) as ZoteroItem;
    parent = att?.parentItem || att;
  }
  if (!parent) return { error: "No parent item" };
  const meta = { key: parent.key, title: parent.getField("title") || "Untitled", creators: fmtCreators(parent.getCreators()), date: parent.getField("date") || "", abstract: parent.getField("abstractNote") || "", doi: parent.getField("DOI") || "", url: parent.getField("url") || "", tags: parent.getTags().map((t) => t.tag), itemType: parent.itemType };
  let outline: unknown[] = [], totalPages = 0;
  if (att) {
    const reader = self._activeReader();
    const ri = reader ? await self._readerInternals() : null;
    const pv = ri?.pv;
    if (pv?._pdfPages) {
      totalPages = Object.keys(pv._pdfPages).length;
      if (pv._outline) outline = flattenOutline(pv._outline, 0);
    }
    if (!totalPages) {
      const cf = Zotero.Fulltext.getItemCacheFile(att);
      if (cf && await IOUtils.exists(cf.path)) totalPages = 1;
    }
  }
  const existingNotes: unknown[] = [];
  try { for (const nid of parent.getNotes()) { const n = Zotero.Items.get(nid) as ZoteroItem; if (!n) continue; const title = n.getNoteTitle() || ""; const tags = n.getTags().map((t) => t.tag); existingNotes.push({ key: n.key, title, tags, isAgentNote: tags.includes("Agent-Summary") }); } } catch (_) {}
  const annotations = await self._getAnnotations(parent);
  return { meta, totalPages, outline, annotations, existingNotes };
}

export async function ingestPages(self: ZPContext, params: Params): Promise<unknown> {
  const from = parseInt(params.from || "1");
  const to = parseInt(params.to || String(from + 7));
  const key = params.key;
  let att: ZoteroItem | null = null, parent: ZoteroItem | null = null;
  if (key) {
    parent = Zotero.Items.getByLibraryAndKey(1, key);
    if (!parent) return { error: "Item not found: " + key };
    if (parent.isRegularItem()) {
      const pdfs = (Zotero.Items.get(parent.getAttachments()) as ZoteroItem[]).filter((a) => a.attachmentContentType === "application/pdf");
      att = pdfs[0] || null;
    } else if (parent.isAttachment()) { att = parent; parent = att.parentItem || att; }
  } else {
    const reader = self._activeReader();
    if (!reader) return { error: "No active reader and no ?key= provided" };
    await reader._initPromise;
    att = Zotero.Items.get(reader.itemID) as ZoteroItem;
    parent = att?.parentItem || att;
  }
  if (!parent || !att) return { error: "No attachment found" };
  const reader = self._activeReader();
  const ri = reader ? await self._readerInternals() : null;
  const pv = ri?.pv;
  const pages: Array<{ page: number; text: string }> = [];
  let totalPages = 0;
  if (pv?._pdfPages) {
    const pdfPages = pv._pdfPages;
    const pageKeys = Object.keys(pdfPages).map(Number).sort((a, b) => a - b);
    totalPages = pageKeys.length;
    for (const pi of pageKeys) {
      const pageNum = pi + 1;
      if (pageNum < from || pageNum > to) continue;
      const chars = pdfPages[pi]?.chars;
      if (!chars?.length) { pages.push({ page: pageNum, text: "" }); continue; }
      let text = "";
      for (let ci = 0; ci < chars.length; ci++) { text += chars[ci].c; if (chars[ci].wordBreakAfter && ci < chars.length - 1) text += " "; }
      pages.push({ page: pageNum, text: text.trim() });
    }
  }
  if (!pages.length && totalPages === 0) {
    const cf = Zotero.Fulltext.getItemCacheFile(att);
    if (cf && await IOUtils.exists(cf.path)) {
      const ft = await IOUtils.readUTF8(cf.path);
      if (ft) { pages.push({ page: 1, text: ft }); totalPages = 1; }
    }
  }
  const hasMore = to < totalPages;
  return { itemKey: parent.key, from, to: Math.min(to, totalPages), totalPages, hasMore, pages };
}

export async function ingestWrite(self: ZPContext, body: Record<string, unknown>): Promise<unknown> {
  const parentKey = body.parentKey as string;
  const parent = Zotero.Items.getByLibraryAndKey(1, parentKey);
  if (!parent) return { error: "Parent item not found: " + parentKey };
  const prefix = (body.prefix as string) || "[ZP-Index]";
  const tag = (body.tag as string) || "Agent-Summary";
  if (body.deleteExisting) {
    try { for (const nid of parent.getNotes()) { const n = Zotero.Items.get(nid) as ZoteroItem; if (n?.getNoteTitle?.()?.startsWith(prefix)) await n.eraseTx(); } } catch (_) {}
  }
  const created: Array<{ key: string; title: string }> = [];
  for (const noteSpec of body.notes as Array<{ html: string; extraTags?: string[] }>) {
    const note = new Zotero.Item("note");
    note.libraryID = parent.libraryID;
    note.parentID = parent.id;
    note.setNote(noteSpec.html);
    note.addTag(tag);
    if (noteSpec.extraTags) for (const t of noteSpec.extraTags) note.addTag(t);
    await note.saveTx();
    created.push({ key: note.key, title: note.getNoteTitle() });
  }
  self._pushEvent("ingest-write", { parentKey, prefix, count: created.length, noteKeys: created.map((c) => c.key) });
  return { ok: true, parentKey, prefix, tag, created };
}

export function itemView(item: ZoteroItem): Record<string, unknown> {
  return {
    key: item.key, itemType: item.itemType, title: item.getField("title") || "Untitled",
    creators: fmtCreators(item.getCreators()), date: item.getField("date") || "",
    abstract: item.getField("abstractNote") || null, doi: item.getField("DOI") || null,
    url: item.getField("url") || null, tags: item.getTags().map((t) => t.tag), dateAdded: item.dateAdded,
  };
}

export async function getAnnotations(item: ZoteroItem): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  try {
    let pdfs: ZoteroItem[] = [];
    if (item.isRegularItem()) pdfs = (Zotero.Items.get(item.getAttachments()) as ZoteroItem[]).filter((a) => a.attachmentContentType === "application/pdf");
    else if (item.isAttachment() && item.attachmentContentType === "application/pdf") pdfs = [item];
    for (const pdf of pdfs) {
      for (const anno of pdf.getAnnotations()) {
        out.push({ key: anno.key, type: anno.annotationType, text: anno.annotationText || "", comment: anno.annotationComment || "", color: anno.annotationColor || "", page: anno.annotationPageLabel || "", sortIndex: anno.annotationSortIndex || "" });
      }
    }
  } catch (_) {}
  out.sort((a, b) => ((a.sortIndex as string) || "").localeCompare((b.sortIndex as string) || ""));
  return out;
}

export async function getFullText(item: ZoteroItem, maxChars: number): Promise<string | null> {
  try {
    let pdf: ZoteroItem | null = null;
    if (item.isRegularItem()) pdf = (Zotero.Items.get(item.getAttachments()) as ZoteroItem[]).find((a) => a.attachmentContentType === "application/pdf") || null;
    else if (item.isAttachment() && item.attachmentContentType === "application/pdf") pdf = item;
    if (!pdf) return null;
    const cf = Zotero.Fulltext.getItemCacheFile(pdf);
    if (!cf || !(await IOUtils.exists(cf.path))) return null;
    const t = await IOUtils.readUTF8(cf.path);
    return t ? (t.length > maxChars ? t.substring(0, maxChars) + "\u2026" : t) : null;
  } catch (_) { return null; }
}
