import type { ZPContext, Params, ReaderInternals } from "./types.js";
import {
  fmtCreators, flattenOutline,
  buildWordsFromChars, buildLinesFromWords, buildSearchableText, findMatchRects,
  parsePageList,
} from "./helpers.js";

function findItem(key: string): ZoteroItem | null {
  for (const lib of Zotero.Libraries.getAll()) {
    const item = Zotero.Items.getByLibraryAndKey(lib.libraryID, key);
    if (item) return item as ZoteroItem;
  }
  return null;
}

function findCollection(key: string) {
  for (const lib of Zotero.Libraries.getAll()) {
    const col = Zotero.Collections.getByLibraryAndKey(lib.libraryID, key);
    if (col) return col;
  }
  return null;
}

function getSelectedCol(): ZoteroCollection | null {
  try {
    const zp = Zotero.getActiveZoteroPane();
    if (!zp) return null;
    if (typeof zp.getSelectedCollections === "function") {
      const cols = zp.getSelectedCollections();
      return cols?.[0] || null;
    }
    if (typeof zp.getSelectedCollection === "function") return zp.getSelectedCollection() || null;
    return null;
  } catch (_) { return null; }
}

export async function captureSnapshot(self: ZPContext, params: Params): Promise<unknown> {
  const maxItems = parseInt(params.maxItems || "20");
  const fullTextChars = parseInt(params.fullTextChars || "3000");
  const reader = await self._getReaderState();
  let library = "", collection = null as string | null, collectionKey = null as string | null;
  try {
    const zp = Zotero.getActiveZoteroPane();
    if (zp) {
      const sc = getSelectedCol();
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
      const sc = getSelectedCol();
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
        const sc = getSelectedCol();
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
      const item = findItem(focusKey);
      if (item) {
        annotations = await self._getAnnotations(item);
        fullTextExcerpt = await self._getFullText(item, fullTextChars);
      }
    } catch (_) {}
  }
  return { timestamp: new Date().toISOString(), plugin: "zotero-pair", library, collection, collectionKey, reader, selectedItems, visibleItems, annotations, fullTextExcerpt };
}

export async function getItemDetail(self: ZPContext, key: string): Promise<unknown> {
  const item = findItem(key);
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

  function extractPageText(pageIndex: number): string {
    const page = pdfPages[pageIndex];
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

async function renderPageToDataUrl(ri: ReaderInternals, pageNum: number, maxDim: number): Promise<string | null> {
  try {
    const pdfDoc = ri.pv._pdfDocument || ri.pv.pdfDocument;
    if (pdfDoc) {
      const page = await pdfDoc.getPage(pageNum);
      const vp = page.getViewport({ scale: 1.0 });
      const scale = Math.min(1, maxDim / Math.max(vp.width, vp.height));
      const scaledVp = page.getViewport({ scale });
      const iw = ri.iw;
      const canvas = iw.document.createElement("canvas") as HTMLCanvasElement;
      canvas.width = Math.round(scaledVp.width);
      canvas.height = Math.round(scaledVp.height);
      const ctx = canvas.getContext("2d")!;
      await page.render({ canvasContext: ctx, viewport: scaledVp }).promise;
      return canvas.toDataURL("image/png");
    }
  } catch (_) {}
  try {
    const innerFrame = ri.iw.document.querySelector("iframe") as HTMLIFrameElement | null;
    const doc = innerFrame?.contentDocument || (innerFrame as unknown as { contentWindow?: { document?: Document } })?.contentWindow?.document || ri.iw.document;
    const canvas = doc.querySelector('.page[data-page-number="' + pageNum + '"] canvas') as HTMLCanvasElement | null;
    if (canvas && canvas.width > 10) {
      const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
      if (scale < 1) {
        const tmp = doc.createElement("canvas") as HTMLCanvasElement;
        tmp.width = Math.round(canvas.width * scale);
        tmp.height = Math.round(canvas.height * scale);
        tmp.getContext("2d")!.drawImage(canvas, 0, 0, tmp.width, tmp.height);
        return tmp.toDataURL("image/png");
      }
      return canvas.toDataURL("image/png");
    }
  } catch (_) {}
  return null;
}

export async function capturePageOffscreen(self: ZPContext, params: Params): Promise<unknown> {
  const ri = await self._readerInternals();
  if (!ri) return { active: false };
  const att = Zotero.Items.get(ri.reader.itemID) as ZoteroItem;
  const parent = att?.parentItem || att;
  const ps = self._pageState();
  const maxDim = parseInt(params.maxDim || "1200");

  if (params.pages) {
    const pageNums = parsePageList(params.pages, ps.totalPages);
    if (!pageNums.length) return { error: "No valid pages in list" };
    const pagesOut: Array<{ page: number; hasImage: boolean; image: string | null }> = [];
    for (const p of pageNums) {
      const dataUrl = await renderPageToDataUrl(ri, p, maxDim);
      pagesOut.push({ page: p, hasImage: !!dataUrl, image: dataUrl });
    }
    return {
      active: true,
      itemKey: parent?.key || "",
      title: parent?.getField?.("title") || "Untitled",
      totalPages: ps.totalPages,
      pageCount: pagesOut.length,
      pages: pagesOut,
    };
  }

  const targetPage = parseInt(params.page || "0");
  if (!targetPage || targetPage < 1) return { error: "page or pages required (1-indexed)" };
  const dataUrl = await renderPageToDataUrl(ri, targetPage, maxDim);
  return {
    active: true,
    itemKey: parent?.key || "",
    title: parent?.getField?.("title") || "Untitled",
    page: targetPage,
    totalPages: ps.totalPages,
    hasImage: !!dataUrl,
    image: dataUrl,
  };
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
  const targetPage = params.page ? parseInt(params.page) : ps.pageIndex + 1;
  const pdfPages = ri.pv._pdfPages || {};
  const rawKey = targetPage - 1; // 0-indexed internal key
  const pageLabels: string[] | null = ri.pv._pageLabels || null;
  const pageLabel = pageLabels?.[rawKey] || null;
  const pdfPage = pdfPages[rawKey];
  if (!pdfPage) return { active: true, page: targetPage, pageLabel, error: "Page not loaded" };
  const chars = pdfPage.chars || [];
  const words = buildWordsFromChars(chars as PdfChar[]);
  const lines = buildLinesFromWords(words);
  return {
    active: true, itemKey: parent.key, page: targetPage, pageLabel, totalPages: ps.totalPages,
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
  const cPageKeys = Object.keys(pdfPages).map(Number).sort((a, b) => a - b);
  const processPage = (rawKey: number, logicalPage: number) => {
    const page = pdfPages[rawKey];
    if (!page?.overlays) return;
    for (const k of Object.keys(page.overlays)) {
      const o = page.overlays[k];
      if (o.type !== "citation") continue;
      const wordText = (o.word || []).map((c: { c?: string }) => c.c || "").join("");
      citations.push({
        page: logicalPage, text: wordText, rect: o.position?.rects?.[0] || null, rects: o.position?.rects || [],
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
  if (targetPage !== null) {
    if (pdfPages[targetPage]) processPage(targetPage, targetPage + 1);
  } else {
    for (let i = 0; i < cPageKeys.length; i++) processPage(cPageKeys[i], cPageKeys[i] + 1);
  }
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
  for (let idx = 0; idx < pageKeys.length; idx++) {
    if (allMatches.length >= maxResults) break;
    const rawKey = pageKeys[idx];
    const chars = pdfPages[rawKey]?.chars;
    if (!chars?.length) continue;
    const { text, textToChar } = buildSearchableText(chars as Array<{ c: string; wordBreakAfter?: boolean }>);
    const matches = findMatchRects(chars as PdfChar[], textToChar, text, params.query, maxResults - allMatches.length);
    for (const m of matches) { m.page = rawKey + 1; allMatches.push(m); }
  }
  if (params.navigate === true && allMatches.length > 0) {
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
    item = findItem(key);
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
  if (params.key) col = findCollection(params.key) || Zotero.Collections.get(params.key as unknown as number);
  if (!col && source !== "reader") try { col = getSelectedCol(); } catch (_) {}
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
  return { collectionKey: col.key, collectionName: col.name, source: params.key ? "explicit" : (col === getSelectedCol() ? "sidebar" : "reader"), itemCount: itemViews.length, items: itemViews };
}

export async function ingestRead(self: ZPContext, params: Params): Promise<unknown> {
  const key = params.key;
  let att: ZoteroItem | null = null, parent: ZoteroItem | null = null;
  if (key) {
    parent = findItem(key);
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
      const ps = self._pageState();
      totalPages = ps.totalPages;
      if (pv._outline) outline = flattenOutline(pv._outline, 0);
    }
    if (!totalPages) {
      const cf = Zotero.Fulltext.getItemCacheFile(att);
      if (cf && await IOUtils.exists(cf.path)) totalPages = 1;
    }
  }
  const existingNotes: unknown[] = [];
  try {
    for (const nid of parent.getNotes()) {
      const n = Zotero.Items.get(nid) as ZoteroItem;
      if (!n) continue;
      const title = n.getNoteTitle() || "";
      const tags = n.getTags().map((t) => t.tag);
      const vMatch = title.match(/ v(\d+)$/);
      existingNotes.push({ key: n.key, title, tags, isAgentNote: tags.includes("Agent-Summary"), version: vMatch ? parseInt(vMatch[1]) : (title.startsWith("[ZP-Index]") ? 1 : undefined) });
    }
  } catch (_) {}
  const annotations = await self._getAnnotations(parent);
  return { meta, totalPages, outline, annotations, existingNotes };
}

export async function ingestPages(self: ZPContext, params: Params): Promise<unknown> {
  const from = parseInt(params.from || "1");
  const to = parseInt(params.to || String(from + 7));
  const key = params.key;
  let att: ZoteroItem | null = null, parent: ZoteroItem | null = null;
  if (key) {
    parent = findItem(key);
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

  // Find the correct reader for this attachment (not necessarily the active one)
  let pv: Record<string, unknown> | null = null;
  for (const r of Zotero.Reader._readers) {
    try {
      if (r.itemID === att.id) {
        await r._initPromise;
        const iw = r._iframeWindow?.wrappedJSObject;
        if (iw?._reader?._primaryView) { pv = iw._reader._primaryView; break; }
      }
    } catch (_) {}
  }

  const pages: Array<{ page: number; pageLabel?: string; text: string }> = [];
  let totalPages = 0;
  const pageLabels: string[] | null = (pv as Record<string, unknown> | null)?._pageLabels as string[] | null || null;
  if (pv?._pdfPages) {
    const pdfPages = pv._pdfPages as Record<number, Record<string, unknown>>;
    const pageKeys = Object.keys(pdfPages).map(Number).sort((a, b) => a - b);
    const ps = self._pageState();
    totalPages = ps.totalPages;
    // If reading from a non-active reader, get totalPages from that reader's state
    if (key) {
      for (const r of Zotero.Reader._readers) {
        try {
          if (r.itemID === att!.id) {
            const iw = r._iframeWindow?.wrappedJSObject;
            const st = iw?._reader?._state;
            const pvStats = st?.primaryViewStats;
            if (pvStats?.pagesCount) totalPages = pvStats.pagesCount;
            break;
          }
        } catch (_) {}
      }
    }
    for (let idx = 0; idx < pageKeys.length; idx++) {
      const rawKey = pageKeys[idx];
      const pdfPage = rawKey + 1; // 1-indexed PDF page matching navigate N
      if (pdfPage < from || pdfPage > to) continue;
      const label = pageLabels?.[rawKey] || undefined;
      const chars = pdfPages[rawKey]?.chars;
      if (!chars?.length) { pages.push({ page: pdfPage, pageLabel: label, text: "" }); continue; }
      let text = "";
      for (let ci = 0; ci < chars.length; ci++) { text += chars[ci].c; if (chars[ci].wordBreakAfter && ci < chars.length - 1) text += " "; }
      const citationTexts: string[] = [];
      const overlays = pdfPages[rawKey]?.overlays;
      if (overlays) {
        for (const ok of Object.keys(overlays)) {
          const o = overlays[ok];
          if (o.type === "citation") {
            const wordText = (o.word || []).map((c: { c?: string }) => c.c || "").join("");
            if (wordText) citationTexts.push(wordText);
          }
        }
      }
      pages.push({
        page: pdfPage,
        pageLabel: label,
        text: text.trim(),
        citations: citationTexts.length ? citationTexts : undefined,
      });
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
  // PDF.js only keeps pages near the viewport loaded — say so instead of silently returning fewer pages.
  const got = new Set(pages.map((p) => p.page));
  const notLoaded: number[] = [];
  for (let p = from; p <= Math.min(to, totalPages); p++) if (!got.has(p)) notLoaded.push(p);
  return {
    itemKey: parent.key, from, to: Math.min(to, totalPages), totalPages, hasMore, pages,
    notLoaded: notLoaded.length ? notLoaded : undefined,
  };
}

export async function ingestWrite(self: ZPContext, body: Record<string, unknown>): Promise<unknown> {
  const parentKey = body.parentKey as string;
  const parent = findItem(parentKey);
  if (!parent) return { error: "Parent item not found: " + parentKey };
  const prefix = (body.prefix as string) || "[ZP-Index]";
  const tag = (body.tag as string) || "Agent-Summary";
  const existingVersions: Record<string, number> = {};
  try {
    for (const nid of parent.getNotes()) {
      const n = Zotero.Items.get(nid) as ZoteroItem;
      if (!n) continue;
      const title = n.getNoteTitle() || "";
      if (!title.startsWith(prefix)) continue;
      const vMatch = title.match(/v(\d+)$/);
      const base = vMatch ? title.replace(/ v\d+$/, "") : title;
      const ver = vMatch ? parseInt(vMatch[1]) : 1;
      if (!existingVersions[base] || ver > existingVersions[base]) existingVersions[base] = ver;
    }
  } catch (_) {}
  const created: Array<{ key: string; title: string; version: number }> = [];
  for (const noteSpec of body.notes as Array<{ html: string; extraTags?: string[] }>) {
    const titleMatch = (noteSpec.html || "").match(/<h1[^>]*>([^<]+)<\/h1>/i);
    const baseTitle = titleMatch ? titleMatch[1].trim() : prefix;
    const nextVersion = (existingVersions[baseTitle] || 0) + 1;
    const versionedHtml = noteSpec.html.replace(
      /(<h1[^>]*>)([^<]+)(<\/h1>)/i,
      `$1$2 v${nextVersion}$3`,
    );
    const note = new Zotero.Item("note");
    note.libraryID = parent.libraryID;
    note.parentID = parent.id;
    note.setNote(versionedHtml);
    note.addTag(tag);
    if (noteSpec.extraTags) for (const t of noteSpec.extraTags) note.addTag(t);
    await note.saveTx();
    existingVersions[baseTitle] = nextVersion;
    created.push({ key: note.key, title: note.getNoteTitle(), version: nextVersion });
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

/** List all collections across all libraries (no GUI selection required). */
export async function listCollections(_self: ZPContext): Promise<unknown> {
  const collections: Array<Record<string, unknown>> = [];
  for (const lib of Zotero.Libraries.getAll()) {
    let cols: ZoteroCollection[] = [];
    try {
      cols = Zotero.Collections.getByLibrary(lib.libraryID, true) || [];
    } catch (_) { continue; }
    for (const col of cols) {
      let itemCount = 0;
      let indexedCount = 0;
      try {
        const items = (await col.getChildItems()) as ZoteroItem[];
        const regular = items.filter((i) => i.isRegularItem());
        itemCount = regular.length;
        for (const it of regular) {
          for (const nid of it.getNotes()) {
            const n = Zotero.Items.get(nid) as ZoteroItem;
            if (n && ((n.getNoteTitle() || "").startsWith("[ZP-Index]") || n.getTags().some((t) => t.tag === "Agent-Summary"))) {
              indexedCount++;
              break;
            }
          }
        }
      } catch (_) {}
      collections.push({
        key: col.key,
        name: col.name,
        libraryID: lib.libraryID,
        libraryName: lib.name || "My Library",
        parentKey: col.parentKey || null,
        itemCount,
        indexedCount,
      });
    }
  }
  return { count: collections.length, collections };
}

/** Search Zotero library metadata (title, creators, abstract, tags) without GUI or RAG. */
export async function searchLibrary(_self: ZPContext, params: Params): Promise<unknown> {
  const query = (params.query || "").trim().toLowerCase();
  const tagFilter = (params.tag || "").trim().toLowerCase();
  const authorFilter = (params.author || "").trim().toLowerCase();
  const limit = Math.min(Math.max(parseInt(params.limit || "20") || 20, 1), 200);

  const rows = await Zotero.DB.queryAsync(
    "SELECT itemID FROM items JOIN itemTypes USING (itemTypeID) WHERE typeName NOT IN ('attachment','note','annotation') AND itemID NOT IN (SELECT itemID FROM deletedItems) ORDER BY dateModified DESC",
  );
  const allIds = rows.map((r) => r.itemID as number);
  const loaded = await Zotero.Items.getAsync(allIds);

  const matches: Array<Record<string, unknown>> = [];
  for (const raw of loaded) {
    if (!raw || !raw.isRegularItem()) continue;
    const title = raw.getField("title") || "Untitled";
    const creators = fmtCreators(raw.getCreators());
    const date = raw.getField("date") || "";
    const abstract = raw.getField("abstractNote") || "";
    const tags = raw.getTags().map((t) => t.tag);

    if (tagFilter && !tags.some((t) => t.toLowerCase().includes(tagFilter))) continue;
    if (authorFilter && !creators.toLowerCase().includes(authorFilter)) continue;
    if (query) {
      const hay = `${title}\n${creators}\n${abstract}\n${tags.join(" ")}`.toLowerCase();
      if (!hay.includes(query)) continue;
    }

    let hasIndex = false;
    try {
      for (const nid of raw.getNotes()) {
        const n = Zotero.Items.get(nid) as ZoteroItem;
        if (n && ((n.getNoteTitle() || "").startsWith("[ZP-Index]") || n.getTags().some((t) => t.tag === "Agent-Summary"))) {
          hasIndex = true;
          break;
        }
      }
    } catch (_) {}

    matches.push({
      key: raw.key,
      itemType: raw.itemType,
      title,
      creators,
      date,
      doi: raw.getField("DOI") || null,
      tags,
      hasIndex,
    });
    if (matches.length >= limit) break;
  }

  return { query: params.query || "", tag: params.tag || null, author: params.author || null, count: matches.length, items: matches };
}
