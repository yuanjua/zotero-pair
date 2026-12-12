import type { ZPContext, JumpParams } from "./types.js";
import { parseJumpUrl, buildSearchableText } from "./helpers.js";
import { isZpNote } from "./notes.js";

/** Identifies this load of the addon. DOM left behind by an earlier load (dev:reload, upgrade) carries another value. */
export const INSTANCE = Math.random().toString(36).slice(2);

export function injectUI(self: ZPContext): void {
  try {
    injectReaderToolbar(self);
    injectContextMenu(self);
    hookNoteLinks(self);
  } catch (_) {}
}

function isDead(o: unknown): boolean {
  try { return Components.utils.isDeadWrapper(o); } catch (_) { return true; }
}

/**
 * addEventListener that shutdown() undoes, so a removed or reloaded addon leaves no live handlers behind.
 * (An AbortSignal is not enough: the PDF viewer's content document ignores signals from other windows.)
 */
export function listen(self: ZPContext, target: EventTarget, type: string, fn: (e: Event) => void, capture = false): void {
  target.addEventListener(type, fn, capture);
  self._hooks = self._hooks.filter((h) => !isDead(h.target)); // Zotero nukes references to closed readers
  self._hooks.push({ target, type, fn, capture });
}

/** Undo everything injected into Zotero's windows. Called by shutdown(): uninstall, disable, upgrade and dev reload. */
export function removeInjectedUI(self: ZPContext): void {
  for (const h of self._hooks) {
    try { h.target.removeEventListener(h.type, h.fn, h.capture); } catch (_) {}
  }
  self._hooks = [];
  try {
    const doc = Zotero.getMainWindow()?.document;
    for (const id of ["zp-stylesheet", "zp-dropdown-panel", "zp-ctx-ingest", "zp-ctx-sep"]) doc?.getElementById(id)?.remove();
  } catch (_) {}
  for (const reader of Zotero.Reader._readers) {
    try {
      const rdoc = reader._iframeWindow?.document;
      for (const id of ["zp-toolbar-btns", "zp-reader-styles"]) rdoc?.getElementById(id)?.remove();
    } catch (_) {} // a reader that is closing can throw "dead object"
  }
}

export function hookNoteLinks(self: ZPContext): void {
  try {
    const win = Zotero.getMainWindow();
    if (!win) return;
    const doc = win.document;
    const editorFrames = doc.querySelectorAll("iframe#editor-view");
    for (const frame of editorFrames) {
      if (self._hookedNoteEditors.has(frame)) continue;
      try {
        const editorDoc = (frame as HTMLIFrameElement).contentDocument
          || ((frame as unknown as { contentWindow?: { document?: Document } }).contentWindow?.document);
        if (!editorDoc?.body) continue;
        listen(self, editorDoc, "click", function (e: Event) {
          let el = e.target as HTMLElement | null;
          while (el && el !== editorDoc.body) {
            if (el.tagName === "A") break;
            el = el.parentElement;
          }
          if (!el || el === editorDoc.body || el.tagName !== "A") return;
          const href = el.getAttribute("href") || (el as HTMLAnchorElement).href || "";
          const jump = parseJumpUrl(href);
          if (!jump) return;
          e.preventDefault();
          e.stopPropagation();
          executeJump(self, jump);
        }, true);
        self._hookedNoteEditors.add(frame);
      } catch (_) {}
    }
  } catch (_) {}
}

export function executeJump(self: ZPContext, jump: JumpParams): void {
  const win = Zotero.getMainWindow();
  if (!win) return;
  let reader: ZoteroReader | null = null;

  if (jump.attach) {
    for (const r of Zotero.Reader._readers) {
      try {
        const att = Zotero.Items.get(r.itemID) as ZoteroItem;
        if (att && att.key === jump.attach) { reader = r; break; }
      } catch (_) {}
    }
  }
  if (!reader) reader = self._activeReader();
  if (!reader) {
    try {
      const zp = (win as unknown as { ZoteroPane?: ZoteroPane }).ZoteroPane || Zotero.getActiveZoteroPane();
      const sel = zp?.getSelectedItems() || [];
      let parentId: number | null = null;
      if (sel.length === 1 && sel[0].isNote()) parentId = sel[0].parentItemID;
      if (parentId) {
        for (const t of win.Zotero_Tabs._tabs) {
          if (t.type !== "reader") continue;
          const r = Zotero.Reader.getByTabID(t.id);
          if (!r) continue;
          const att = Zotero.Items.get(r.itemID) as ZoteroItem;
          if (att && att.parentItemID === parentId) {
            reader = r;
            win.Zotero_Tabs.select(t.id);
            break;
          }
        }
      }
    } catch (_) {}
  }
  if (!reader) {
    self._showNotification({ message: "Open the PDF first, then click the link", headline: "Jump" });
    return;
  }

  const readerTab = win.Zotero_Tabs._tabs.find(
    (t) => t.type === "reader" && Zotero.Reader.getByTabID(t.id) === reader,
  );
  if (readerTab) win.Zotero_Tabs.select(readerTab.id);

  const pageIndex = resolvePageIndex(reader, jump.page);
  if (jump.y) {
    const x = parseFloat(jump.x) || 0;
    const y = parseFloat(jump.y);
    const w = parseFloat(jump.w) || 200;
    const h = parseFloat(jump.h) || 20;
    try {
      reader.navigate({ position: { pageIndex, rects: [[x, y, x + w, y + h]] } });
      win.setTimeout(function () { applyVisualPulse(reader!, pageIndex, [x, y, x + w, y + h]); }, 250);
      return;
    } catch (_) {}
  }
  reader.navigate({ pageIndex });
  if (jump.target) {
    win.setTimeout(function () { findAndScrollToText(self, reader!, pageIndex, jump.target); }, 300);
  } else {
    win.setTimeout(function () { applyVisualPulse(reader!, pageIndex); }, 250);
  }
}

function applyVisualPulse(reader: ZoteroReader, pageIndex: number, rect?: number[]): void {
  try {
    const iw = reader._iframeWindow?.wrappedJSObject;
    if (!iw) return;
    const innerFrame = iw.document.querySelector("iframe") as HTMLIFrameElement | null;
    const innerDoc = innerFrame?.contentDocument
      || (innerFrame as unknown as { contentWindow?: { document?: Document } })?.contentWindow?.document
      || iw.document;
    if (!innerDoc) return;

    for (const old of innerDoc.querySelectorAll(".zp-jump-pulse")) {
      old.remove();
    }

    const pageNum = pageIndex + 1;
    const pageEl = innerDoc.querySelector('.page[data-page-number="' + pageNum + '"]') as HTMLElement | null;
    if (!pageEl) return;

    const pulse = innerDoc.createElement("div");
    pulse.className = "zp-jump-pulse";

    if (rect && rect.length === 4) {
      const [x1, y1, x2, y2] = rect;
      pulse.style.left = Math.min(x1, x2) + "px";
      pulse.style.top = Math.min(y1, y2) + "px";
      pulse.style.width = Math.max(24, Math.abs(x2 - x1)) + "px";
      pulse.style.height = Math.max(16, Math.abs(y2 - y1)) + "px";
    } else {
      pulse.style.top = "20px";
      pulse.style.left = "20px";
      pulse.style.right = "20px";
      pulse.style.height = "50px";
    }

    pageEl.appendChild(pulse);
    const win = Zotero.getMainWindow();
    win?.setTimeout(() => {
      try { pulse.remove(); } catch (_) {}
    }, 2200);
  } catch (_) {}
}

/**
 * Resolve a page number (which may be a page label like "2924" or a physical 1-indexed number)
 * to a 0-indexed pageIndex for reader.navigate().
 *
 * Strategy:
 * 1. Check if the page number matches a page label → use that label's index
 * 2. Fall back to (page - 1) for simple 1-indexed physical pages
 *
 * This handles journal papers (labels "2924", "2925"...), papers with front matter
 * (labels "-", "-", "-", "-", "1", "2"...), and normal arXiv papers ("1", "2", "3"...).
 */
function resolvePageIndex(reader: ZoteroReader, page: number): number {
  try {
    const iw = reader._iframeWindow?.wrappedJSObject;
    const labels: string[] | null = iw?._reader?._primaryView?._pageLabels;
    if (labels) {
      const pageStr = String(page);
      const labelIdx = labels.indexOf(pageStr);
      if (labelIdx >= 0) return labelIdx;
    }
  } catch (_) {}
  return page - 1;
}

function findAndScrollToText(self: ZPContext, reader: ZoteroReader, pageIndex: number, target: string): void {
  try {
    const ir = reader._internalReader || reader._iframeWindow?.wrappedJSObject?._reader;
    const pv = ir?._primaryView;
    const page = pv?._pdfPages?.[pageIndex];
    if (!page?.chars) { searchAndHighlight(reader, target, pageIndex); return; }
    const { text, textToChar } = buildSearchableText(page.chars);
    const rawTarget = decodeURIComponent(target);

    // Normalize abbreviated targets: "Fig 3" → also try "Figure 3", "Eq 2" → "Equation 2", etc.
    const variants = [rawTarget];
    const abbrevMap: [RegExp, string][] = [
      [/^Fig\.?\s*/i, "Figure "],
      [/^Eq\.?\s*/i, "Equation "],
      [/^Tab\.?\s*/i, "Table "],
      [/^Alg\.?\s*/i, "Algorithm "],
      [/^Sec\.?\s*/i, "Section "],
      [/^Thm\.?\s*/i, "Theorem "],
    ];
    for (const [pat, full] of abbrevMap) {
      if (pat.test(rawTarget)) {
        variants.push(rawTarget.replace(pat, full));
      }
    }

    // For each variant, try caption match first ("Figure 3:"), then dot, then plain
    let idx = -1;
    let matchStr = rawTarget.toLowerCase();
    for (const v of variants) {
      const s = v.toLowerCase();
      const captionIdx = text.toLowerCase().indexOf(s + ":");
      if (captionIdx >= 0) { idx = captionIdx; matchStr = s; break; }
      const dotIdx = text.toLowerCase().indexOf(s + ".");
      if (dotIdx >= 0) { idx = dotIdx; matchStr = s; break; }
      const plainIdx = text.toLowerCase().indexOf(s);
      if (plainIdx >= 0 && idx < 0) { idx = plainIdx; matchStr = s; }
    }

    if (idx >= 0) {
      let startCI = -1, endCI = -1;
      for (let ti = idx; ti < idx + matchStr.length; ti++) {
        const ci = textToChar[ti];
        if (ci >= 0) { if (startCI < 0) startCI = ci; endCI = ci; }
      }
      if (startCI >= 0 && endCI >= 0) {
        const sc = page.chars[startCI], ec = page.chars[endCI];
        const rect = [
          Math.min(sc.rect[0], ec.rect[0]), Math.min(sc.rect[1], ec.rect[1]),
          Math.max(sc.rect[2], ec.rect[2]), Math.max(sc.rect[3], ec.rect[3]),
        ];
        reader.navigate({ position: { pageIndex, rects: [rect] } });
        applyVisualPulse(reader, pageIndex, rect);
        return;
      }
    }
    searchAndHighlight(reader, target, pageIndex);
  } catch (_) {
    searchAndHighlight(reader, target, pageIndex);
  }
}

function searchAndHighlight(reader: ZoteroReader, targetId: string, pageIndex?: number): void {
  try {
    const iw = reader._iframeWindow?.wrappedJSObject;
    if (!iw) return;
    const innerFrame = iw.document.querySelector("iframe") as HTMLIFrameElement | null;
    const innerWin = innerFrame?.contentWindow;
    if (!innerWin) return;
    const ri = (innerWin as unknown as { wrappedJSObject?: Record<string, unknown> }).wrappedJSObject || innerWin;
    const findCtrl = (ri as Record<string, unknown>).PDFViewerApplication
      ? ((ri as Record<string, unknown>).PDFViewerApplication as Record<string, unknown>).findController as FindController
      : (ri as Record<string, unknown>)._reader
        ? ((ri as Record<string, unknown>)._reader as Record<string, unknown>)._primaryView
          ? (((ri as Record<string, unknown>)._reader as Record<string, unknown>)._primaryView as Record<string, unknown>)._findController as FindController
          : null
        : null;
    if (findCtrl) {
      const q = targetId.replace(/([A-Z])([\d])/g, "$1 $2");
      findCtrl.executeCommand("find", {
        query: q, highlightAll: true, caseSensitive: false,
        phraseSearch: false, findPrevious: false,
      });
    }
    if (pageIndex !== undefined) {
      applyVisualPulse(reader, pageIndex);
    }
  } catch (_) {}
}

export function isCurrentPaperIndexed(self: ZPContext): boolean {
  try {
    const reader = self._activeReader();
    if (!reader) return false;
    const att = Zotero.Items.get(reader.itemID) as ZoteroItem;
    if (!att) return false;
    const parent = Zotero.Items.get(att.parentItemID || att.id) as ZoteroItem;
    if (!parent) return false;
    for (const nid of parent.getNotes()) {
      const note = Zotero.Items.get(nid) as ZoteroItem;
      if (!note) continue;
      const tags = note.getTags?.()?.map((t: { tag: string }) => t.tag) || [];
      if (isZpNote(tags)) return true;
    }
    return false;
  } catch (_) { return false; }
}

export function injectReaderToolbar(self: ZPContext): void {
  const win = Zotero.getMainWindow();
  if (!win) return;
  const doc = win.document;
  self._injectCSS();

  const reader = self._activeReader();
  self._currentPaperIndexed = isCurrentPaperIndexed(self);

  if (!reader) return;
  const iw = reader._iframeWindow;
  if (!iw) return;
  const rdoc = iw.document;
  const endSection = rdoc.querySelector(".toolbar .end");
  if (!endSection) return;

  const existing = rdoc.getElementById("zp-toolbar-btns");
  if (existing) {
    if (existing.getAttribute("data-zp-instance") === INSTANCE) {
      updateButtonStates(self);
      return;
    }
    // Left over from a previous load of the addon: drop it so the new buttons and styles apply.
    existing.remove();
    rdoc.getElementById("zp-reader-styles")?.remove();
  }

  // Inject ZP styles into reader iframe if not already there
  if (!rdoc.getElementById("zp-reader-styles")) {
    const style = rdoc.createElement("style");
    style.id = "zp-reader-styles";
    style.textContent = `
      #zp-toolbar-btns {
        display: flex;
        align-items: center;
        gap: 2px;
        margin: 0 2px;
        padding-left: 5px;
        border-left: 1px solid var(--fill-quinary);
      }
      .zp-toolbar-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        padding: 0;
        border: none;
        border-radius: 5px;
        background: transparent;
        color: var(--fill-secondary); /* same colour as Zotero's own toolbar buttons (light and dark) */
        cursor: pointer;
      }
      .zp-toolbar-btn:hover {
        background: var(--fill-quinary);
      }
      .zp-toolbar-btn:active {
        background: var(--fill-quarternary);
      }
      .zp-toolbar-btn svg {
        width: 16px;
        height: 16px;
      }
      .zp-tab-num {
        box-sizing: border-box;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 16px;
        height: 16px;
        padding: 0 2px;
        border: 1.5px solid currentColor;
        border-radius: 4px;
        font-size: 10px;
        font-weight: 700;
        line-height: 1;
      }
    `;
    rdoc.head.appendChild(style);
  }

  const wrapper = rdoc.createElement("div");
  wrapper.id = "zp-toolbar-btns";
  wrapper.setAttribute("data-zp-instance", INSTANCE);

  // Catalogue: connected nodes; Semantic Index: sticky-note outline.
  const ICON_CATALOGUE = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="4.5" r="2.5"/><path d="m10.2 6.3-3.9 3.9"/><circle cx="4.5" cy="12" r="2.5"/><path d="m13.8 6.3 3.9 3.9"/><circle cx="19.5" cy="12" r="2.5"/><path d="m10.2 17.7-3.9-3.9"/><path d="m13.8 17.7 3.9-3.9"/><circle cx="12" cy="19.5" r="2.5"/></svg>';
  const ICON_INDEX = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h14a2 2 0 0 1 2 2v9l-7 7H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M14 21v-5a2 2 0 0 1 2-2h5"/></svg>';

  const navBtns = [
    { id: "zp-btn-catalogue", label: "Catalogue", noteTag: "ZP-Catalogue", icon: ICON_CATALOGUE },
    { id: "zp-btn-notes", label: "Semantic Index", noteTag: "ZP-SemanticIndex", icon: ICON_INDEX },
  ];
  for (const nb of navBtns) {
    const btn = rdoc.createElement("button");
    btn.id = nb.id;
    btn.className = "toolbar-button zp-toolbar-btn";
    btn.title = nb.label;
    btn.innerHTML = nb.icon;
    if (!self._currentPaperIndexed) btn.style.display = "none";
    btn.addEventListener("click", function () { toggleDropdown(self, nb.noteTag, nb.label); });
    wrapper.appendChild(btn);
  }

  // Dynamically discover any custom ZP-Tab:<name> notes on the active paper
  addCustomTabButtons(self, rdoc, wrapper);

  const findBtn = endSection.querySelector(".find");
  if (findBtn) {
    endSection.insertBefore(wrapper, findBtn);
  } else {
    endSection.appendChild(wrapper);
  }

  // Close dropdown when clicking reader toolbar or PDF content (outside ZP buttons)
  listen(self, rdoc, "mousedown", (e) => {
    const panel = doc.getElementById("zp-dropdown-panel");
    if (!panel?.classList.contains("visible")) return;
    if ((e.target as HTMLElement)?.closest?.("#zp-toolbar-btns")) return;
    panel.classList.remove("visible");
  }, true);
  try {
    const iwu = (iw as unknown as { wrappedJSObject?: typeof iw }).wrappedJSObject || iw;
    const innerFrame = iwu.document.querySelector("iframe") as HTMLIFrameElement | null;
    const innerDoc = innerFrame?.contentDocument
      || (innerFrame as unknown as { contentWindow?: { document?: Document } })?.contentWindow?.document;
    if (innerDoc) {
      listen(self, innerDoc, "mousedown", () => {
        const panel = doc.getElementById("zp-dropdown-panel");
        if (panel?.classList.contains("visible")) panel.classList.remove("visible");
      }, true);
    }
  } catch (_) {}

  createDropdownPanel(self, doc);
}

function createDropdownPanel(self: ZPContext, doc: Document): void {
  const stale = doc.getElementById("zp-dropdown-panel");
  if (stale) {
    if (stale.getAttribute("data-zp-instance") === INSTANCE) return;
    stale.remove(); // left over from a previous load of the addon
  }
  const panel = doc.createElement("div");
  panel.id = "zp-dropdown-panel";
  panel.setAttribute("data-zp-instance", INSTANCE);

  const header = doc.createElement("div");
  header.id = "zp-dropdown-header";
  const title = doc.createElement("span");
  title.id = "zp-dropdown-title";
  header.appendChild(title);
  const closeBtn = doc.createElement("button");
  closeBtn.id = "zp-dropdown-close";
  closeBtn.textContent = "\u2715";
  closeBtn.addEventListener("click", () => panel.classList.remove("visible"));
  header.appendChild(closeBtn);
  panel.appendChild(header);

  const content = doc.createElement("div");
  content.id = "zp-dropdown-content";
  panel.appendChild(content);
  doc.documentElement.appendChild(panel);

  listen(self, doc, "mousedown", (e) => {
    if (!panel.classList.contains("visible")) return;
    if (panel.contains(e.target as Node)) return;
    panel.classList.remove("visible");
  }, true);
}

function toggleDropdown(self: ZPContext, tag: string, label: string): void {
  const doc = Zotero.getMainWindow()?.document;
  if (!doc) return;
  const panel = doc.getElementById("zp-dropdown-panel") as HTMLElement | null;
  if (!panel) return;
  const contentEl = doc.getElementById("zp-dropdown-content") as HTMLElement;
  const titleEl = doc.getElementById("zp-dropdown-title") as HTMLElement;

  if (panel.classList.contains("visible") && panel.dataset.currentTag === tag) {
    panel.classList.remove("visible");
    return;
  }
  const noteHtml = getIndexNoteHtml(self, tag);
  if (!noteHtml) {
    self._showNotification({ headline: "Not Found", message: "No " + label + " note. Run Index skill first." });
    return;
  }
  titleEl.textContent = label;
  while (contentEl.firstChild) contentEl.removeChild(contentEl.firstChild);
  const win = Zotero.getMainWindow()!;
  const parser = new win.DOMParser();
  const parsed = parser.parseFromString(
    "<div xmlns='http://www.w3.org/1999/xhtml'>" + noteHtml + "</div>",
    "application/xhtml+xml",
  );
  if (parsed.querySelector("parsererror")) {
    const htmlDoc = parser.parseFromString(noteHtml, "text/html");
    const imported = doc.importNode(htmlDoc.body, true);
    while (imported.firstChild) contentEl.appendChild(imported.firstChild);
  } else {
    const imported = doc.importNode(parsed.documentElement, true);
    while (imported.firstChild) contentEl.appendChild(imported.firstChild);
  }
  panel.dataset.currentTag = tag;
  panel.classList.add("visible");

  for (const link of contentEl.querySelectorAll("a")) {
    const href = link.getAttribute("href") || "";
    const jump = parseJumpUrl(href);
    if (jump) {
      link.addEventListener("click", (e) => {
        e.preventDefault();
        executeJump(self, jump);
      });
    }
  }
}

export function getIndexNoteHtml(self: ZPContext, tag: string): string | null {
  try {
    const reader = self._activeReader();
    if (!reader) return null;
    const att = Zotero.Items.get(reader.itemID) as ZoteroItem;
    if (!att) return null;
    const parent = Zotero.Items.get(att.parentItemID || att.id) as ZoteroItem;
    if (!parent) return null;
    const candidates: Array<{ note: ZoteroItem; version: number }> = [];
    for (const nid of parent.getNotes()) {
      const note = Zotero.Items.get(nid) as ZoteroItem;
      if (!note) continue;
      const tags = note.getTags().map((t) => t.tag);
      const ntitle = note.getNoteTitle() || "";
      if (!tags.includes(tag)) continue;
      const vMatch = ntitle.match(/ v(\d+)$/);
      candidates.push({ note, version: vMatch ? parseInt(vMatch[1]) : 1 });
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => b.version - a.version);
    return candidates[0].note.getNote();
  } catch (_) { return null; }
}

export function injectContextMenu(self: ZPContext): void {
  try {
    const win = Zotero.getMainWindow();
    if (!win) return;
    const menu = win.document.getElementById("zotero-itemmenu");
    if (!menu) return;
    const existing = win.document.getElementById("zp-ctx-ingest");
    if (existing?.getAttribute("data-zp-instance") === INSTANCE) return;
    // Left over from an earlier load (its handler belongs to code that is gone), or this is a reopened main window.
    existing?.remove();
    win.document.getElementById("zp-ctx-sep")?.remove();
    const sep = (win.document as unknown as { createXULElement(tag: string): Element }).createXULElement("menuseparator");
    sep.id = "zp-ctx-sep";
    menu.appendChild(sep);
    const item = (win.document as unknown as { createXULElement(tag: string): Element }).createXULElement("menuitem");
    item.id = "zp-ctx-ingest";
    item.setAttribute("data-zp-instance", INSTANCE);
    item.setAttribute("label", "Zotero Pair: Build RAG Index");
    item.addEventListener("command", function () {
      const selected = Zotero.getActiveZoteroPane()?.getSelectedItems() || [];
      const keys = selected.filter((i) => i.isRegularItem()).map((i) => i.key);
      if (!keys.length) return;
      self._pushEvent("ui-trigger-skill", { skill: "skills/zotero-pair-note/SKILL.md", itemKeys: keys, triggeredFrom: "context-menu" });
      self._showNotification({ headline: "Agent Dispatched", message: "Ingesting " + keys.length + " item(s)..." });
    });
    menu.appendChild(item);
  } catch (_) {}
}

/**
 * Discover custom `ZP-Tab:<id>` notes attached to the active paper, oldest tab first (note item ids grow
 * with creation time, so that order is stable and gives each tab its number on the toolbar).
 */
function discoverCustomTabs(self: ZPContext): Array<{ id: string; tag: string; label: string }> {
  const found = new Map<string, { id: string; tag: string; label: string; first: number }>();
  try {
    const reader = self._activeReader();
    if (!reader) return [];
    const att = Zotero.Items.get(reader.itemID) as ZoteroItem;
    if (!att) return [];
    const parent = Zotero.Items.get(att.parentItemID || att.id) as ZoteroItem;
    if (!parent) return [];
    for (const nid of parent.getNotes()) {
      const note = Zotero.Items.get(nid) as ZoteroItem;
      if (!note) continue;
      const tags = note.getTags?.()?.map((t: { tag: string }) => t.tag) || [];
      for (const tag of tags) {
        if (!tag.startsWith("ZP-Tab:")) continue;
        const id = tag.slice("ZP-Tab:".length).trim().toLowerCase();
        if (!id || id === "catalogue" || id === "semantic_index") continue;
        const prev = found.get(id);
        if (prev) {
          prev.first = Math.min(prev.first, nid);
          continue;
        }
        const label = id
          .split(/[_-]+/)
          .filter(Boolean)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(" ");
        found.set(id, { id, tag, label, first: nid });
      }
    }
  } catch (_) {}
  return [...found.values()].sort((x, y) => x.first - y.first);
}

/** One numbered button (1, 2, 3 …) per custom tab on the paper. */
function addCustomTabButtons(self: ZPContext, rdoc: Document, wrapper: HTMLElement): void {
  discoverCustomTabs(self).forEach((ct, i) => {
    const btn = rdoc.createElement("button");
    btn.id = `zp-btn-tab-${ct.id}`;
    btn.className = "toolbar-button zp-toolbar-btn zp-custom-tab-btn";
    btn.title = ct.label;
    const num = rdoc.createElement("span");
    num.className = "zp-tab-num";
    num.textContent = String(i + 1);
    btn.appendChild(num);
    btn.addEventListener("click", function () { toggleDropdown(self, ct.tag, ct.label); });
    wrapper.appendChild(btn);
  });
}

export function updateButtonStates(self: ZPContext): void {
  try {
    const reader = self._activeReader();
    if (!reader) return;
    const iw = reader._iframeWindow;
    if (!iw) return;
    const rdoc = iw.document;
    const indexed = self._currentPaperIndexed;
    for (const id of ["zp-btn-catalogue", "zp-btn-notes"]) {
      const nb = rdoc.getElementById(id) as HTMLElement | null;
      if (nb) nb.style.display = indexed ? "" : "none";
    }

    // Reconcile custom ZP-Tab:* buttons dynamically when notes change or tab switches
    const wrapper = rdoc.getElementById("zp-toolbar-btns");
    if (wrapper) {
      for (const old of Array.from(wrapper.querySelectorAll(".zp-custom-tab-btn"))) {
        old.remove();
      }
      addCustomTabButtons(self, rdoc, wrapper);
    }

    const mainDoc = Zotero.getMainWindow()?.document;
    const panel = mainDoc?.getElementById("zp-dropdown-panel");
    if (panel?.classList.contains("visible") && !indexed) {
      panel.classList.remove("visible");
    }
  } catch (_) {}
}

export function showNotification(body: { message: string; headline?: string; timeout?: string }): { ok: boolean; message?: string; error?: string } {
  try {
    const pw = new Zotero.ProgressWindow();
    pw.changeHeadline(body.headline || "Zotero Pair");
    pw.addDescription(body.message);
    pw.show();
    pw.startCloseTimer(parseInt(body.timeout || "4000"));
    return { ok: true, message: body.message };
  } catch (e) { return { ok: false, error: String(e) }; }
}
