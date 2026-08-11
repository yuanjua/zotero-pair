import type {
  LongPollWaiter, DwellEntry, EventPayload, PageState,
  ReaderInternals, NotifyBody, Params, ButtonConfig,
} from "./types.js";
import { fmtCreators } from "./helpers.js";
import { registerEndpoints, unregisterEndpoints } from "./endpoints.js";
import {
  injectUI, executeJump, isAgentConnected, isCurrentPaperIndexed,
  updateButtonStates, showNotification, getIndexNoteHtml, triggerSkill,
} from "./ui.js";
import {
  captureSnapshot, getItemDetail, getContext, getScreenshot, getOutline,
  getPageText, getCitations, getAnnotationsMap, searchPdf, getViewport,
  getGraph, getCollectionDetail, ingestRead, ingestPages, ingestWrite,
  itemView, getAnnotations, getFullText,
} from "./data.js";

// eslint-disable-next-line no-var
var ZoteroPair: any = {
  id: null as string | null,
  version: null as string | null,
  rootURI: null as string | null,
  _notifierID: null as string | null,
  _pollTimer: null as NsITimer | null,
  _lastReaderState: null as Record<string, unknown> | null,
  _eventBuffer: [] as EventPayload[],
  _maxBufferSize: 500,
  _hookedReaderTabId: null as string | null,
  _dwellMap: {} as Record<string, number>,
  _dwellCurrent: null as DwellEntry | null,
  _pageVisitCount: {} as Record<string, number>,
  _longPollWaiters: [] as LongPollWaiter[],
  _lastVisualHash: null as string | null,
  _lastScreenshotCache: null as { hash: string; image: string } | null,
  _cssInjected: false,
  _injectedContextMenu: false,
  _skillBusy: false,
  _hookedNoteEditors: new WeakSet<Element>(),

  _currentPaperIndexed: false,
  _lastAgentPollTime: 0,

  _config: {
    buttons: [
      { id: "index", label: "Index", skill: "skills/zotero-pair-note/SKILL.md", prompt: "Build structured notes for this paper", showWhen: "not-indexed" },
      { id: "explain", label: "Explain", skill: "skills/zotero-pair-explain/SKILL.md", prompt: "Explain what I see on this page", children: [
        { id: "explain-page", label: "This Page", skill: "skills/zotero-pair-explain/SKILL.md", prompt: "Explain the text on this page" },
        { id: "figure", label: "Figure", skill: "skills/zotero-pair-figure/SKILL.md", prompt: "Analyze visible figures or diagrams" },
        { id: "formula", label: "Formula", skill: "skills/zotero-pair-formula/SKILL.md", prompt: "Extract and explain this equation or formula" },
      ] },
    ] as ButtonConfig[],
  },

  // ── Lifecycle ──

  init({ id, version, rootURI }: { id: string; version: string; rootURI: string }) {
    this.id = id;
    this.version = version;
    this.rootURI = rootURI;
    this._loadConfig();
    this._registerEndpoints();
    this._registerNotifiers();
    this._startReaderPolling();
    this._injectCSS();
    Zotero.debug("[ZoteroPair] initialized v" + version);
  },

  shutdown() {
    this._flushDwell();
    if (this._notifierID) {
      Zotero.Notifier.unregisterObserver(this._notifierID);
      this._notifierID = null;
    }
    if (this._pollTimer) {
      this._pollTimer.cancel();
      this._pollTimer = null;
    }
    for (const w of this._longPollWaiters) { try { w.resolve?.(); } catch (_) {} }
    this._longPollWaiters = [];
    this._unregisterEndpoints();
    Zotero.debug("[ZoteroPair] shut down");
  },

  // ── Config Persistence ──

  _loadConfig() {
    try {
      const raw = Zotero.Prefs?.get?.("extensions.zotero-pair.buttons") as string | undefined;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) this._config.buttons = parsed;
      }
    } catch (_) {}
  },

  _saveConfig() {
    try {
      Zotero.Prefs?.set?.("extensions.zotero-pair.buttons", JSON.stringify(this._config.buttons));
    } catch (_) {}
  },

  // ── CSS Injection ──

  _injectCSS() {
    if (this._cssInjected) return;
    try {
      const win = Zotero.getMainWindow();
      if (!win) return;
      const doc = win.document;
      if (doc.getElementById("zp-stylesheet")) return;
      const link = doc.createElement("link");
      link.id = "zp-stylesheet";
      link.rel = "stylesheet";
      link.type = "text/css";
      (link as HTMLLinkElement).href = this.rootURI + "zotero-pair.css";
      doc.documentElement.appendChild(link);
      this._cssInjected = true;
    } catch (_) {}
  },

  // ── Endpoint Infrastructure ──

  _ep(path: string, methods: string[], handler: (this: typeof ZoteroPair, req: EndpointRequest) => Promise<EndpointResponse> | EndpointResponse) {
    const self = this;
    const Ctor = function (this: ZoteroEndpoint) {} as unknown as new () => ZoteroEndpoint;
    Ctor.prototype = {
      supportedMethods: methods,
      supportedDataTypes: methods.includes("POST") ? ["application/json"] : undefined,
      permitBookmarklet: false,
      async init(req: EndpointRequest) {
        try {
          return await handler.call(self, req);
        } catch (e: unknown) {
          Zotero.debug("[ZoteroPair] " + path + " error: " + e);
          return [500, "application/json", JSON.stringify({ error: String(e), stack: (e as Error).stack })];
        }
      },
    };
    Zotero.Server.Endpoints[path] = Ctor;
  },

  _json(data: unknown): [number, string, string] {
    return [200, "application/json", JSON.stringify(data, null, 2)];
  },

  _registerEndpoints() { registerEndpoints(this); },
  _unregisterEndpoints() { unregisterEndpoints(); },

  // ── Event System ──

  _pushEvent(type: string, data: Record<string, unknown>) {
    const evt: EventPayload = { type, timestamp: new Date().toISOString(), ...data };
    this._eventBuffer.push(evt);
    if (this._eventBuffer.length > this._maxBufferSize) this._eventBuffer.shift();
    const waiters = this._longPollWaiters.splice(0);
    for (const w of waiters) { try { w.resolve?.(); } catch (_) {} }
  },

  _registerNotifiers() {
    const self = this;
    this._notifierID = Zotero.Notifier.registerObserver({
      notify(event: string, type: string, ids: number[]) {
        if (type === "tab") {
          if (event === "select") { self._pushEvent("tab-select", { tabId: ids[0] }); self._refreshReaderState(); }
          else if (event === "add") self._pushEvent("tab-open", { tabId: ids[0] });
          else if (event === "close") self._pushEvent("tab-close", { tabId: ids[0] });
        } else if (type === "item" && (event === "add" || event === "modify")) {
          self._pushEvent("item-" + event, { itemIds: ids });
          for (const id of ids) {
            try {
              const item = Zotero.Items.get(id) as ZoteroItem;
              if (item?.isAnnotation?.()) {
                self._pushEvent("annotation-" + event, {
                  key: item.key, type: item.annotationType,
                  text: item.annotationText || "",
                  comment: item.annotationComment || "",
                  page: item.annotationPageLabel || "",
                });
              }
            } catch (_) {}
          }
        }
      },
    }, ["tab", "item", "item-tag", "collection-item"], "zotero-pair");
  },

  // ── Selection & Scroll Hooks ──

  _hookSelectionEvents() {
    const ri = this._activeReader();
    if (!ri) return;
    const tabId = Zotero.getMainWindow()?.Zotero_Tabs?.selectedID;
    if (!tabId || this._hookedReaderTabId === tabId) return;
    try {
      const iw = ri._iframeWindow?.wrappedJSObject;
      if (!iw) return;
      const innerFrame = iw.document.querySelector("iframe") as HTMLIFrameElement | null;
      const innerDoc = innerFrame?.contentDocument || (innerFrame as unknown as { contentWindow?: { document?: Document } })?.contentWindow?.document;
      if (!innerDoc) return;
      const vc = innerDoc.getElementById("viewerContainer");
      if (!vc) return;

      const self = this;
      vc.addEventListener("mouseup", function () {
        try {
          const sel = innerDoc.getSelection();
          const text = sel?.toString()?.trim();
          if (text && text.length > 0) {
            const ps = self._pageState();
            self._pushEvent("text-select", {
              itemKey: (self._lastReaderState as Record<string, unknown>)?.itemKey || "",
              page: ps.pageIndex + 1, text,
            });
          }
        } catch (_) {}
      });

      let scrollTimer: ReturnType<typeof setTimeout> | null = null;
      vc.addEventListener("scroll", function () {
        if (scrollTimer) return;
        scrollTimer = setTimeout(function () {
          scrollTimer = null;
          try {
            const ps = self._pageState();
            const last = self._lastReaderState as Record<string, unknown> | null;
            if (last && last.page !== ps.pageIndex + 1) {
              self._pushEvent("scroll-page", {
                itemKey: last.itemKey, from: last.page, to: ps.pageIndex + 1,
              });
            }
          } catch (_) {}
        }, 300);
      });

      this._hookedReaderTabId = tabId;
    } catch (_) {}
  },

  // ── Active Reader ──

  _activeReader(): ZoteroReader | null {
    const win = Zotero.getMainWindow();
    if (!win?.Zotero_Tabs) return null;
    return Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID) || null;
  },

  async _readerInternals(): Promise<ReaderInternals | null> {
    const reader = this._activeReader();
    if (!reader) return null;
    await reader._initPromise;
    const iw = reader._iframeWindow?.wrappedJSObject;
    if (!iw?._reader) return null;
    const pv = iw._reader._primaryView;
    if (!pv) return null;
    return { reader, iw, pv, ir: iw._reader };
  },

  _pageState(): PageState {
    const reader = this._activeReader();
    if (!reader) return { pageIndex: 0, totalPages: 1 };
    const iw = reader._iframeWindow?.wrappedJSObject;
    if (!iw?._reader?._state) return { pageIndex: 0, totalPages: 1 };
    const st = iw._reader._state;
    return {
      pageIndex: st.primaryViewStats?.pageIndex ?? st.primaryViewState?.pageIndex ?? 0,
      totalPages: st.primaryViewStats?.pagesCount ?? 1,
    };
  },

  // ── Polling + Attention ──

  _startReaderPolling() {
    const self = this;
    this._pollTimer = Components.classes["@mozilla.org/timer;1"]
      .createInstance(Components.interfaces.nsITimer) as NsITimer;
    this._pollTimer.initWithCallback(
      { notify() { self._refreshReaderState(); self._hookSelectionEvents(); self._injectUI(); } },
      2000,
      Components.interfaces.nsITimer.TYPE_REPEATING_SLACK,
    );
  },

  _flushDwell() {
    if (this._dwellCurrent) {
      const k = this._dwellCurrent.itemKey + ":" + this._dwellCurrent.page;
      this._dwellMap[k] = (this._dwellMap[k] || 0) + (Date.now() - this._dwellCurrent.since);
    }
  },

  async _refreshReaderState() {
    try {
      const state = await this._getReaderState();
      if (!(state as Record<string, unknown>).active) {
        if ((this._lastReaderState as Record<string, unknown>)?.active) {
          this._flushDwell();
          this._dwellCurrent = null;
          this._pushEvent("reader-close", {});
          this._hookedReaderTabId = null;
        }
        this._lastReaderState = state as Record<string, unknown>;
        return;
      }
      const prev = this._lastReaderState as Record<string, unknown> | null;
      const s = state as Record<string, unknown>;
      const pageChanged = prev?.page !== s.page;
      const itemChanged = prev?.itemKey !== s.itemKey;
      if (!prev?.active) {
        this._pushEvent("reader-open", { itemKey: s.itemKey, title: s.title, page: s.page });
      } else if (itemChanged) {
        this._pushEvent("reader-switch", { from: prev.itemKey, to: s.itemKey, title: s.title });
        this._hookedReaderTabId = null;
      } else if (pageChanged) {
        this._pushEvent("page-change", { itemKey: s.itemKey, from: prev.page, to: s.page });
      }
      if (pageChanged || itemChanged || !prev?.active) {
        this._flushDwell();
        const pk = s.itemKey + ":" + s.page;
        this._pageVisitCount[pk as string] = (this._pageVisitCount[pk as string] || 0) + 1;
        this._dwellCurrent = { itemKey: s.itemKey as string, page: s.page as number, since: Date.now() };
      }
      this._lastReaderState = s;
    } catch (_) {}
  },

  // ── Reader State ──

  async _getReaderState(): Promise<Record<string, unknown>> {
    try {
      const win = Zotero.getMainWindow();
      if (!win?.Zotero_Tabs) return { active: false };
      const tabs = win.Zotero_Tabs;
      if (tabs.selectedType !== "reader") return { active: false, selectedTab: tabs.selectedType };
      const reader = Zotero.Reader.getByTabID(tabs.selectedID);
      if (!reader) return { active: false };
      await reader._initPromise;
      const attachmentItem = Zotero.Items.get(reader.itemID) as ZoteroItem;
      if (!attachmentItem) return { active: false };
      const parentItem = attachmentItem.parentItem || attachmentItem;

      let page: number | null = null, totalPages: number | null = null, selectedText = "";
      try { if (typeof reader.getSelectedText === "function") selectedText = reader.getSelectedText() || ""; } catch (_) {}
      try {
        const iw = reader._iframeWindow?.wrappedJSObject;
        if (iw?._reader?._state) {
          const st = iw._reader._state;
          const pvs = st.primaryViewState;
          const pvStats = st.primaryViewStats;
          if (pvStats) {
            page = (pvStats.pageIndex ?? pvs?.pageIndex ?? -1) + 1;
            totalPages = pvStats.pagesCount || null;
          } else if (pvs) {
            page = (pvs.pageIndex ?? -1) + 1;
          }
          if (page === null && st.primary?.pageIndex !== undefined) {
            page = st.primary.pageIndex + 1;
            totalPages = st.primary.pagesCount || null;
          }
        }
      } catch (_) {}
      if (!selectedText) {
        try {
          const sr = reader._iframeWindow?.wrappedJSObject?._reader?._primaryView?._selectionRanges;
          if (sr?.length) selectedText = sr.map((r) => r.text || "").join(" ");
        } catch (_) {}
      }

      let annotationCount = 0;
      try { annotationCount = attachmentItem.getAnnotations().length; } catch (_) {}

      const openTabs: Array<Record<string, unknown>> = [];
      try {
        for (const tab of tabs._tabs) {
          if (tab.type !== "reader") continue;
          const r = Zotero.Reader.getByTabID(tab.id);
          if (!r) continue;
          const att = Zotero.Items.get(r.itemID) as ZoteroItem;
          const par = att?.parentItem || att;
          openTabs.push({
            tabId: tab.id,
            itemKey: par?.key || att?.key || "",
            title: par?.getField?.("title") || "Untitled",
            selected: tab.id === tabs.selectedID,
          });
        }
      } catch (_) {}

      let dwellMs = 0, visitCount = 0;
      if (page !== null) {
        const pk = parentItem.key + ":" + page;
        dwellMs = this._dwellMap[pk] || 0;
        if (this._dwellCurrent?.itemKey === parentItem.key && this._dwellCurrent?.page === page) {
          dwellMs += Date.now() - this._dwellCurrent.since;
        }
        visitCount = this._pageVisitCount[pk] || 0;
      }

      const visualHash = parentItem.key + ":" + page + ":" + annotationCount + ":" + (selectedText ? "s" : "");
      const visualChanged = visualHash !== this._lastVisualHash;
      if (visualChanged) { this._lastVisualHash = visualHash; this._lastScreenshotCache = null; }

      return {
        active: true, tabId: tabs.selectedID,
        itemKey: parentItem.key, attachmentKey: attachmentItem.key,
        title: parentItem.getField("title") || "Untitled",
        creators: fmtCreators(parentItem.getCreators()),
        date: parentItem.getField("date") || "",
        page, totalPages,
        selectedText: selectedText || null,
        annotationCount, visualHash, visualChanged,
        attention: { dwellMs, visitCount },
        openTabs,
      };
    } catch (e) {
      return { active: false, error: String(e) };
    }
  },

  // ── Delegated Methods (from modules) ──

  _injectUI() { injectUI(this); },
  _executeJump(jump: any) { executeJump(this, jump); },
  _isAgentConnected() { return isAgentConnected(this); },
  _isCurrentPaperIndexed() { return isCurrentPaperIndexed(this); },
  _updateButtonStates() { updateButtonStates(this); },
  _showNotification(body: NotifyBody) { return showNotification(body); },
  _getIndexNoteHtml(tag: string) { return getIndexNoteHtml(this, tag); },
  _triggerSkill(skill: string, prompt: string, label: string) { triggerSkill(this, skill, prompt, label); },

  async _captureSnapshot(params: Params) { return captureSnapshot(this, params); },
  async _getItemDetail(key: string) { return getItemDetail(this, key); },
  async _getContext(params: Params) { return getContext(this, params); },
  async _getScreenshot(params: Params) { return getScreenshot(this, params); },
  async _getOutline() { return getOutline(this); },
  async _getPageText(params: Params) { return getPageText(this, params); },
  async _getCitations(params: Params) { return getCitations(this, params); },
  async _getAnnotationsMap(params: Params) { return getAnnotationsMap(this, params); },
  async _searchPdf(params: { query: string; maxResults?: string; navigate?: boolean }) { return searchPdf(this, params); },
  async _getViewport() { return getViewport(this); },
  async _getGraph(params: Params) { return getGraph(this, params); },
  async _getCollectionDetail(params: Params) { return getCollectionDetail(this, params); },
  async _ingestRead(params: Params) { return ingestRead(this, params); },
  async _ingestPages(params: Params) { return ingestPages(this, params); },
  async _ingestWrite(body: Record<string, unknown>) { return ingestWrite(this, body); },

  _itemView(item: ZoteroItem) { return itemView(item); },
  async _getAnnotations(item: ZoteroItem) { return getAnnotations(item); },
  async _getFullText(item: ZoteroItem, maxChars: number) { return getFullText(item, maxChars); },

  skillDone(message: string) {
    this._skillBusy = false;
    this._currentPaperIndexed = isCurrentPaperIndexed(this);
    updateButtonStates(this);
    if (message) this._showNotification({ headline: "Skill Complete", message });
  },
};

export default ZoteroPair;
