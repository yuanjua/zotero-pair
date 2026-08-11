import type { ZPContext, JumpParams } from "./types.js";
import { parseJumpUrl, buildSearchableText } from "./helpers.js";

export function injectUI(self: ZPContext): void {
  try {
    injectReaderToolbar(self);
    injectContextMenu(self);
    hookNoteLinks(self);
  } catch (_) {}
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
        editorDoc.addEventListener("click", function (e: Event) {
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

  const pageIndex = jump.page - 1;
  if (jump.y) {
    const x = parseFloat(jump.x) || 0;
    const y = parseFloat(jump.y);
    const w = parseFloat(jump.w) || 200;
    const h = parseFloat(jump.h) || 20;
    try {
      reader.navigate({ position: { pageIndex, rects: [[x, y, x + w, y + h]] } });
      return;
    } catch (_) {}
  }
  reader.navigate({ pageIndex });
  if (jump.target) {
    win.setTimeout(function () { findAndScrollToText(self, reader!, pageIndex, jump.target); }, 300);
  }
}

function findAndScrollToText(self: ZPContext, reader: ZoteroReader, pageIndex: number, target: string): void {
  try {
    const pv = reader._internalReader?._primaryView;
    const page = pv?._pdfPages?.[pageIndex];
    if (!page?.chars) { searchAndHighlight(reader, target); return; }
    const { text, textToChar } = buildSearchableText(page.chars);
    const searchStr = decodeURIComponent(target).toLowerCase();
    const idx = text.toLowerCase().indexOf(searchStr);
    if (idx >= 0) {
      let startCI = -1, endCI = -1;
      for (let ti = idx; ti < idx + searchStr.length; ti++) {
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
        return;
      }
    }
    searchAndHighlight(reader, target);
  } catch (_) {
    searchAndHighlight(reader, target);
  }
}

function searchAndHighlight(reader: ZoteroReader, targetId: string): void {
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
  } catch (_) {}
}

export function isAgentConnected(self: ZPContext): boolean {
  if (self._longPollWaiters.length > 0) return true;
  return (Date.now() - self._lastAgentPollTime) < 60000;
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
      const ntitle = (note.getNote?.() || "").substring(0, 60);
      if (ntitle.includes("[ZP-Index]")) return true;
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

  const existing = doc.getElementById("zp-skill-container");
  if (existing) {
    existing.style.display = reader ? "flex" : "none";
    updateButtonStates(self);
    return;
  }

  const container = doc.createElement("div");
  container.id = "zp-skill-container";
  if (!reader) container.style.display = "none";

  const agentOn = isAgentConnected(self);
  const dot = doc.createElement("div");
  dot.id = "zp-agent-dot";
  dot.className = agentOn ? "connected" : "disconnected";
  container.appendChild(dot);

  const label = doc.createElement("span");
  label.id = "zp-status-label";
  label.className = agentOn ? "connected" : "disconnected";
  label.textContent = agentOn ? "Agent Ready" : "No Agent";
  container.appendChild(label);

  container.appendChild(makeSep(doc));

  const navBtns = [
    { id: "zp-btn-catalogue", label: "Catalogue", noteTag: "ZP-Catalogue" },
    { id: "zp-btn-notes", label: "Notes", noteTag: "ZP-SemanticIndex" },
  ];
  for (const nb of navBtns) {
    const btn = doc.createElement("button");
    btn.id = nb.id;
    btn.className = "zp-btn";
    btn.textContent = nb.label;
    if (!self._currentPaperIndexed) btn.style.display = "none";
    btn.addEventListener("click", function () { toggleDropdown(self, nb.noteTag, nb.label); });
    container.appendChild(btn);
  }

  container.appendChild(makeSep(doc));

  for (const sk of self._config.buttons) {
    if (sk.children && sk.children.length > 0) {
      const group = doc.createElement("div");
      group.className = "zp-btn-group";
      group.id = "zp-group-" + sk.id;
      if (sk.showWhen === "not-indexed" && self._currentPaperIndexed) group.style.display = "none";
      if (sk.showWhen === "indexed" && !self._currentPaperIndexed) group.style.display = "none";

      const trigger = doc.createElement("button");
      trigger.id = "zp-btn-" + sk.id;
      trigger.className = "zp-btn";
      trigger.title = sk.prompt;
      trigger.innerHTML = sk.label + " <span class=\"zp-arrow\">\u25BE</span>";
      trigger.addEventListener("click", function (e) {
        e.stopPropagation();
        const menu = group.querySelector(".zp-menu") as HTMLElement;
        if (!menu) return;
        for (const m of doc.querySelectorAll(".zp-menu.open")) {
          if (m !== menu) m.classList.remove("open");
        }
        menu.classList.toggle("open");
      });
      group.appendChild(trigger);

      const menu = doc.createElement("div");
      menu.className = "zp-menu";
      for (const child of sk.children) {
        const item = doc.createElement("button");
        item.className = "zp-menu-item";
        item.textContent = child.label;
        item.title = child.prompt;
        item.addEventListener("click", function (e) {
          e.stopPropagation();
          menu.classList.remove("open");
          triggerSkill(self, child.skill, child.prompt, child.label);
        });
        menu.appendChild(item);
      }
      group.appendChild(menu);
      container.appendChild(group);
    } else {
      const btn = doc.createElement("button");
      btn.id = "zp-btn-" + sk.id;
      btn.className = "zp-btn";
      btn.dataset.showWhen = sk.showWhen || "always";
      btn.title = sk.prompt;
      if (sk.showWhen === "not-indexed" && self._currentPaperIndexed) btn.style.display = "none";
      if (sk.showWhen === "indexed" && !self._currentPaperIndexed) btn.style.display = "none";
      btn.textContent = sk.label;
      btn.addEventListener("click", function () {
        triggerSkill(self, sk.skill, sk.prompt, sk.label);
      });
      container.appendChild(btn);
    }
  }

  const badge = doc.createElement("span");
  badge.id = "zp-info-badge";
  badge.textContent = "?";
  badge.title = "These buttons are customizable. Ask your agent: \"customize my Zotero toolbar buttons\" — e.g. add 'Summarize section', 'Compare with prior work', or 'List key equations'.";
  container.appendChild(badge);

  doc.documentElement.appendChild(container);
  createDropdownPanel(self, doc);

  doc.addEventListener("mousedown", (e) => {
    for (const m of doc.querySelectorAll(".zp-menu.open")) {
      const group = m.parentElement;
      if (group && !group.contains(e.target as Node)) m.classList.remove("open");
    }
  }, true);
}

export function triggerSkill(self: ZPContext, skill: string, prompt: string, label: string): void {
  if (!isAgentConnected(self)) {
    self._showNotification({ headline: "No Agent", message: "Connect an agent first. Use /zotero-pair-connect or run: npx zotero-pair watch" });
    return;
  }
  if (self._skillBusy) {
    self._showNotification({ headline: "Busy", message: "Agent is working on another task..." });
    return;
  }
  self._skillBusy = true;
  updateButtonStates(self);
  const ps = self._pageState();
  let selectedText = "";
  try {
    const r = self._activeReader();
    if (r && typeof r.getSelectedText === "function") selectedText = r.getSelectedText() || "";
  } catch (_) {}
  self._pushEvent("ui-trigger-skill", {
    skill, prompt,
    itemKey: (self._lastReaderState as Record<string, unknown>)?.itemKey || "",
    attachmentKey: (self._lastReaderState as Record<string, unknown>)?.attachmentKey || "",
    title: (self._lastReaderState as Record<string, unknown>)?.title || "",
    page: ps.pageIndex + 1,
    totalPages: ps.totalPages,
    selectedText: selectedText || undefined,
  });
  self._showNotification({ headline: "Agent", message: label + " triggered" });
}

function makeSep(doc: Document): HTMLElement {
  const sep = doc.createElement("div");
  sep.className = "zp-separator";
  return sep as HTMLElement;
}

function createDropdownPanel(self: ZPContext, doc: Document): void {
  if (doc.getElementById("zp-dropdown-panel")) return;
  const panel = doc.createElement("div");
  panel.id = "zp-dropdown-panel";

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

  doc.addEventListener("mousedown", (e) => {
    if (!panel.classList.contains("visible")) return;
    if (panel.contains(e.target as Node)) return;
    const container = doc.getElementById("zp-skill-container");
    if (container?.contains(e.target as Node)) return;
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
    if (jump) link.addEventListener("click", (e) => { e.preventDefault(); executeJump(self, jump); });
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
    const candidates: ZoteroItem[] = [];
    for (const nid of parent.getNotes()) {
      const note = Zotero.Items.get(nid) as ZoteroItem;
      if (!note) continue;
      const tags = note.getTags().map((t) => t.tag);
      if (tags.includes(tag)) { candidates.push(note); continue; }
      const ntitle = (note.getNote() || "").substring(0, 100);
      if (tag === "ZP-Catalogue" && ntitle.includes("[ZP-Index] Catalogue")) candidates.push(note);
      if (tag === "ZP-SemanticIndex" && ntitle.includes("[ZP-Index] Semantic Index")) candidates.push(note);
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => b.dateModified.localeCompare(a.dateModified));
    return candidates[0].getNote();
  } catch (_) { return null; }
}

export function injectContextMenu(self: ZPContext): void {
  if (self._injectedContextMenu) return;
  try {
    const win = Zotero.getMainWindow();
    if (!win) return;
    const menu = win.document.getElementById("zotero-itemmenu");
    if (!menu || win.document.getElementById("zp-ctx-ingest")) return;
    const sep = (win.document as unknown as { createXULElement(tag: string): Element }).createXULElement("menuseparator");
    sep.id = "zp-ctx-sep";
    menu.appendChild(sep);
    const item = (win.document as unknown as { createXULElement(tag: string): Element }).createXULElement("menuitem");
    item.id = "zp-ctx-ingest";
    item.setAttribute("label", "Zotero Pair: Build RAG Index");
    item.addEventListener("command", function () {
      const selected = Zotero.getActiveZoteroPane()?.getSelectedItems() || [];
      const keys = selected.filter((i) => i.isRegularItem()).map((i) => i.key);
      if (!keys.length) return;
      self._pushEvent("ui-trigger-skill", { skill: "skills/zotero-pair-note/SKILL.md", itemKeys: keys, triggeredFrom: "context-menu" });
      self._showNotification({ headline: "Agent Dispatched", message: "Ingesting " + keys.length + " item(s)..." });
    });
    menu.appendChild(item);
    self._injectedContextMenu = true;
  } catch (_) {}
}

export function updateButtonStates(self: ZPContext): void {
  try {
    const doc = Zotero.getMainWindow()?.document;
    if (!doc) return;
    const agentOn = isAgentConnected(self);
    const indexed = self._currentPaperIndexed;
    const dot = doc.getElementById("zp-agent-dot");
    const nextDotClass = agentOn ? "connected" : "disconnected";
    if (dot && dot.className !== nextDotClass) dot.className = nextDotClass;
    const label = doc.getElementById("zp-status-label");
    if (label) {
      const nextText = self._skillBusy ? "Working..." : (agentOn ? "Agent Ready" : "No Agent");
      const nextClass = self._skillBusy ? "connected" : (agentOn ? "connected" : "disconnected");
      if (label.textContent !== nextText) label.textContent = nextText;
      if (label.className !== nextClass) label.className = nextClass;
    }
    for (const id of ["zp-btn-catalogue", "zp-btn-notes"]) {
      const nb = doc.getElementById(id) as HTMLElement | null;
      if (nb) nb.style.display = indexed ? "" : "none";
    }
    for (const sk of self._config.buttons) {
      const el = (doc.getElementById("zp-group-" + sk.id) || doc.getElementById("zp-btn-" + sk.id)) as HTMLElement | null;
      if (el && sk.showWhen) {
        if (sk.showWhen === "not-indexed") el.style.display = indexed ? "none" : "";
        else if (sk.showWhen === "indexed") el.style.display = indexed ? "" : "none";
      }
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
