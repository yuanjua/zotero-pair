/* Zotero Pair — Main Extension Module (v0.4.0)
 *
 * Dual-rail architecture: HTTP endpoints + WebSocket push on :23120
 *
 * HTTP READ:  status, reader, snapshot, item, context, events, screenshot,
 *             outline, pagetext, citations, annotations-map, viewport, graph
 * HTTP WRITE: navigate, annotate, search, notify, exec
 * WebSocket:  ws://127.0.0.1:23120 — real-time event push (replaces polling)
 */

var ZoteroPair = {
  id: null,
  version: null,
  rootURI: null,
  _notifierID: null,
  _pollTimer: null,
  _lastReaderState: null,
  _eventBuffer: [],
  _maxBufferSize: 500,
  _hookedReaderTabId: null,

  // Attention tracking
  _dwellMap: {},
  _dwellCurrent: null,
  _pageVisitCount: {},

  // Long-poll waiters (replaces raw WS, works within Zotero.Server)
  _longPollWaiters: [],

  // Lazy screenshot: cache last visual hash to skip redundant encoding
  _lastVisualHash: null,
  _lastScreenshotCache: null,

  init({ id, version, rootURI }) {
    this.id = id;
    this.version = version;
    this.rootURI = rootURI;
    this._registerEndpoints();
    this._registerNotifiers();
    this._startReaderPolling();
    this._injectCSS();
    Zotero.debug("[ZoteroPair] initialized v" + version);
  },

  _cssInjected: false,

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
      link.href = this.rootURI + "zotero-pair.css";
      doc.documentElement.appendChild(link);
      this._cssInjected = true;
      Zotero.debug("[ZoteroPair] CSS injected");
    } catch (_) {}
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
    for (const w of this._longPollWaiters) { try { w.resolve(); } catch (_) {} }
    this._longPollWaiters = [];
    this._unregisterEndpoints();
    Zotero.debug("[ZoteroPair] shut down");
  },

  // ═══════════════════════════════════════════════════════════
  // Endpoint Registration
  // ═══════════════════════════════════════════════════════════

  _endpointPaths: [
    "/zotero-pair/status",
    "/zotero-pair/reader",
    "/zotero-pair/snapshot",
    "/zotero-pair/item",
    "/zotero-pair/context",
    "/zotero-pair/events",
    "/zotero-pair/screenshot",
    "/zotero-pair/outline",
    "/zotero-pair/pagetext",
    "/zotero-pair/citations",
    "/zotero-pair/annotations-map",
    "/zotero-pair/viewport",
    "/zotero-pair/graph",
    "/zotero-pair/navigate",
    "/zotero-pair/annotate",
    "/zotero-pair/search",
    "/zotero-pair/notify",
    "/zotero-pair/exec",
    "/zotero-pair/ingest",
    "/zotero-pair/ingest-write",
    "/zotero-pair/skill-done",
    "/zotero-pair/jump",
    "/zotero-pair/collection",
  ],

  _ep(path, methods, handler) {
    const self = this;
    Zotero.Server.Endpoints[path] = function () {};
    Zotero.Server.Endpoints[path].prototype = {
      supportedMethods: methods,
      supportedDataTypes: methods.includes("POST") ? ["application/json"] : undefined,
      permitBookmarklet: false,
      init: async function (req) {
        try {
          return await handler.call(self, req);
        } catch (e) {
          Zotero.debug("[ZoteroPair] " + path + " error: " + e);
          return [500, "application/json", JSON.stringify({ error: String(e), stack: e.stack })];
        }
      },
    };
  },

  _json(data) {
    return [200, "application/json", JSON.stringify(data, null, 2)];
  },

  _registerEndpoints() {
    // ── GET status ──
    this._ep("/zotero-pair/status", ["GET"], function () {
      return this._json({
        plugin: "zotero-pair", version: this.version,
        zoteroVersion: Zotero.version, connected: true,
        endpoints: this._endpointPaths,
        eventBufferSize: this._eventBuffer.length,
        longPollWaiters: this._longPollWaiters.length,
      });
    });

    // ── GET reader ──
    this._ep("/zotero-pair/reader", ["GET"], async function () {
      return this._json(await this._getReaderState());
    });

    // ── GET snapshot ──
    this._ep("/zotero-pair/snapshot", ["GET"], async function (req) {
      return this._json(await this._captureSnapshot(this._params(req)));
    });

    // ── GET item ──
    this._ep("/zotero-pair/item", ["GET"], async function (req) {
      const p = this._params(req);
      if (!p.key) return [400, "application/json", '{"error":"?key= required"}'];
      return this._json(await this._getItemDetail(p.key));
    });

    // ── GET context ──
    this._ep("/zotero-pair/context", ["GET"], async function (req) {
      return this._json(await this._getContext(this._params(req)));
    });

    // ── GET events (?wait=30 for long-poll, blocks until events arrive) ──
    this._ep("/zotero-pair/events", ["GET"], async function (req) {
      const p = this._params(req);
      const waitSec = parseInt(p.wait || "0");
      if (this._eventBuffer.length > 0 || waitSec <= 0) {
        return this._json({ events: this._eventBuffer.splice(0) });
      }
      return new Promise((resolve) => {
        const waiter = { resolve: null, timer: null };
        const done = () => {
          if (waiter.timer) { waiter.timer.cancel(); waiter.timer = null; }
          this._longPollWaiters = this._longPollWaiters.filter(w => w !== waiter);
          resolve(this._json({ events: this._eventBuffer.splice(0) }));
        };
        waiter.resolve = done;
        const self = this;
        const timer = Components.classes["@mozilla.org/timer;1"]
          .createInstance(Components.interfaces.nsITimer);
        timer.initWithCallback({ notify() { done(); } },
          waitSec * 1000, Components.interfaces.nsITimer.TYPE_ONE_SHOT);
        waiter.timer = timer;
        this._longPollWaiters.push(waiter);
      });
    });

    // ── GET screenshot ──
    this._ep("/zotero-pair/screenshot", ["GET"], async function (req) {
      return this._json(await this._getScreenshot(this._params(req)));
    });

    // ── GET outline (PDF TOC) ──
    this._ep("/zotero-pair/outline", ["GET"], async function () {
      return this._json(await this._getOutline());
    });

    // ── GET pagetext (per-page text with bounding boxes) ──
    this._ep("/zotero-pair/pagetext", ["GET"], async function (req) {
      return this._json(await this._getPageText(this._params(req)));
    });

    // ── GET citations (citation overlays from modified PDF.js) ──
    this._ep("/zotero-pair/citations", ["GET"], async function (req) {
      return this._json(await this._getCitations(this._params(req)));
    });

    // ── GET annotations-map (annotations with PDF coordinates) ──
    this._ep("/zotero-pair/annotations-map", ["GET"], async function (req) {
      return this._json(await this._getAnnotationsMap(this._params(req)));
    });

    // ── POST navigate ──
    this._ep("/zotero-pair/navigate", ["POST"], async function (req) {
      const body = req.data;
      if (!body) return [400, "application/json", '{"error":"JSON body required"}'];
      const reader = this._activeReader();
      if (!reader) return [404, "application/json", '{"error":"No active reader"}'];
      await reader._initPromise;
      const loc = {};
      if (body.page !== undefined) loc.pageIndex = parseInt(body.page) - 1;
      else if (body.pageIndex !== undefined) loc.pageIndex = parseInt(body.pageIndex);
      if (body.annotationKey) loc.annotationID = body.annotationKey;
      if (body.position) loc.position = body.position;
      reader.navigate(loc);
      this._pushEvent("navigate", { location: loc });
      return this._json({ ok: true, location: loc });
    });

    // ── POST annotate ──
    this._ep("/zotero-pair/annotate", ["POST"], async function (req) {
      const body = req.data;
      if (!body) return [400, "application/json", '{"error":"JSON body required"}'];
      const reader = this._activeReader();
      if (!reader) return [404, "application/json", '{"error":"No active reader"}'];
      await reader._initPromise;
      const att = Zotero.Items.get(reader.itemID);
      if (!att) return [404, "application/json", '{"error":"No attachment"}'];
      const pi = (parseInt(body.page || "1") - 1);
      const anno = {
        key: Zotero.DataObjectUtilities.generateKey(),
        type: body.type || "note",
        color: body.color || "#ffd400",
        pageLabel: String(pi + 1),
        sortIndex: String(pi).padStart(5, "0") + "|000000|00000",
        position: body.position || { pageIndex: pi, rects: [[0, 0, 0, 0]] },
        comment: body.comment || body.text || "",
      };
      if (body.text && body.type === "highlight") {
        anno.text = body.text;
      }
      const saved = await Zotero.Annotations.saveFromJSON(att, anno);
      this._pushEvent("annotate", { key: saved.key, comment: anno.comment });
      return this._json({ ok: true, key: saved.key });
    });

    // ── POST search (PDF.js find with bounding boxes) ──
    this._ep("/zotero-pair/search", ["POST"], async function (req) {
      const body = req.data;
      if (!body?.query) return [400, "application/json", '{"error":"body.query required"}'];
      return this._json(await this._searchPdf(body));
    });

    // ── GET viewport (scroll position + visible area for smart crop) ──
    this._ep("/zotero-pair/viewport", ["GET"], async function () {
      return this._json(await this._getViewport());
    });

    // ── GET graph (knowledge graph: related items, citations network) ──
    this._ep("/zotero-pair/graph", ["GET"], async function (req) {
      return this._json(await this._getGraph(this._params(req)));
    });

    // ── POST notify (inject toast into Zotero UI) ──
    this._ep("/zotero-pair/notify", ["POST"], async function (req) {
      const body = req.data;
      if (!body?.message) return [400, "application/json", '{"error":"body.message required"}'];
      return this._json(this._showNotification(body));
    });

    // ── POST exec ──
    this._ep("/zotero-pair/exec", ["POST"], async function (req) {
      const body = req.data;
      if (!body?.code) return [400, "application/json", '{"error":"body.code required"}'];
      const AF = Object.getPrototypeOf(async function () {}).constructor;
      const result = await new AF("Zotero", body.code)(Zotero);
      return this._json({ ok: true, result: result ?? null });
    });

    // ── GET ingest (O(n) single-pass: all pages text + outline + citations + meta) ──
    this._ep("/zotero-pair/ingest", ["GET"], async function (req) {
      return this._json(await this._ingestRead(this._params(req)));
    });

    // ── POST skill-done (agent signals completion, re-enables UI buttons) ──
    this._ep("/zotero-pair/skill-done", ["POST"], async function (req) {
      const body = req.data || {};
      this.skillDone(body.message || "Done");
      this._pushEvent("skill-done", { skill: body.skill || "", message: body.message || "" });
      return this._json({ ok: true });
    });

    // ── GET jump (note hyperlink handler — navigates PDF reader) ──
    this._ep("/zotero-pair/jump", ["GET"], async function (req) {
      const sp = new URLSearchParams(req.searchParams || "");
      const page = parseInt(sp.get("page"), 10);
      if (isNaN(page) || page < 1)
        return [400, "text/plain", "page= required"];
      const target = sp.get("target") || "";
      this._executeJump({
        page, target,
        attach: sp.get("attach") || "",
        x: sp.get("x") || "",
        y: sp.get("y") || "",
        w: sp.get("w") || "",
        h: sp.get("h") || "",
      });
      return [200, "text/html", "<html><body><script>window.close()</script>Jumped to page " + page + "</body></html>"];
    });

    // ── GET collection (items in current or specified collection) ──
    this._ep("/zotero-pair/collection", ["GET"], async function (req) {
      return this._json(await this._getCollectionDetail(this._params(req)));
    });

    // ── POST ingest-write (write generated notes back as tagged child items) ──
    this._ep("/zotero-pair/ingest-write", ["POST"], async function (req) {
      const body = req.data;
      if (!body?.notes) return [400, "application/json", '{"error":"body.notes[] required"}'];
      return this._json(await this._ingestWrite(body));
    });
  },

  _unregisterEndpoints() {
    for (const ep of this._endpointPaths) delete Zotero.Server.Endpoints[ep];
  },

  _params(req) {
    const o = {};
    if (req.searchParams) for (const [k, v] of req.searchParams) o[k] = v;
    if (req.query) for (const k of Object.keys(req.query)) o[k] = req.query[k];
    return o;
  },

  _activeReader() {
    const win = Zotero.getMainWindow();
    if (!win?.Zotero_Tabs) return null;
    return Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID) || null;
  },

  // Returns { iw, pv, reader } or null — the PDF.js internals
  async _readerInternals() {
    const reader = this._activeReader();
    if (!reader) return null;
    await reader._initPromise;
    const iw = reader._iframeWindow?.wrappedJSObject;
    if (!iw?._reader) return null;
    const pv = iw._reader._primaryView;
    return { reader, iw, pv, ir: iw._reader };
  },

  _pageState() {
    const reader = this._activeReader();
    if (!reader) return { pageIndex: 0, totalPages: 1 };
    const iw = reader._iframeWindow?.wrappedJSObject;
    if (!iw?._reader?._state) return { pageIndex: 0, totalPages: 1 };
    const st = iw._reader._state;
    const pvStats = st.primaryViewStats;
    const pvs = st.primaryViewState;
    return {
      pageIndex: pvStats?.pageIndex ?? pvs?.pageIndex ?? 0,
      totalPages: pvStats?.pagesCount ?? 1,
    };
  },

  // ═══════════════════════════════════════════════════════════
  // Event System + Notifiers
  // ═══════════════════════════════════════════════════════════

  _pushEvent(type, data) {
    const evt = { type, timestamp: new Date().toISOString(), ...data };
    this._eventBuffer.push(evt);
    if (this._eventBuffer.length > this._maxBufferSize) this._eventBuffer.shift();
    const waiters = this._longPollWaiters.splice(0);
    for (const w of waiters) { try { w.resolve(); } catch (_) {} }
  },

  _registerNotifiers() {
    const self = this;
    this._notifierID = Zotero.Notifier.registerObserver({
      notify(event, type, ids) {
        if (type === "tab") {
          if (event === "select") { self._pushEvent("tab-select", { tabId: ids[0] }); self._refreshReaderState(); }
          else if (event === "add") self._pushEvent("tab-open", { tabId: ids[0] });
          else if (event === "close") self._pushEvent("tab-close", { tabId: ids[0] });
        } else if (type === "item" && (event === "add" || event === "modify")) {
          self._pushEvent("item-" + event, { itemIds: ids });
          for (const id of ids) {
            try {
              const item = Zotero.Items.get(id);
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

  // ═══════════════════════════════════════════════════════════
  // Selection Event Hooking (replaces polling for text selection)
  // ═══════════════════════════════════════════════════════════

  _hookSelectionEvents() {
    const ri = this._activeReader();
    if (!ri) return;
    const tabId = Zotero.getMainWindow()?.Zotero_Tabs?.selectedID;
    if (this._hookedReaderTabId === tabId) return;

    try {
      const iw = ri._iframeWindow?.wrappedJSObject;
      if (!iw) return;
      const innerFrame = iw.document.querySelector("iframe");
      const innerDoc = innerFrame?.contentDocument || innerFrame?.contentWindow?.document;
      if (!innerDoc) return;

      const self = this;
      const vc = innerDoc.getElementById("viewerContainer");
      if (!vc) return;

      // mouseup on viewer → capture selection instantly
      vc.addEventListener("mouseup", function () {
        try {
          const sel = innerDoc.getSelection();
          const text = sel?.toString()?.trim();
          if (text && text.length > 0) {
            const ps = self._pageState();
            self._pushEvent("text-select", {
              itemKey: self._lastReaderState?.itemKey || "",
              page: ps.pageIndex + 1,
              text,
            });
          }
        } catch (_) {}
      });

      // scroll on viewer → track viewport changes
      let scrollTimer = null;
      vc.addEventListener("scroll", function () {
        if (scrollTimer) return;
        scrollTimer = innerDoc.defaultView.setTimeout(function () {
          scrollTimer = null;
          try {
            const ps = self._pageState();
            if (self._lastReaderState && self._lastReaderState.page !== ps.pageIndex + 1) {
              self._pushEvent("scroll-page", {
                itemKey: self._lastReaderState.itemKey,
                from: self._lastReaderState.page,
                to: ps.pageIndex + 1,
              });
            }
          } catch (_) {}
        }, 300);
      });

      this._hookedReaderTabId = tabId;
      Zotero.debug("[ZoteroPair] selection events hooked on tab " + tabId);
    } catch (e) {
      Zotero.debug("[ZoteroPair] hook error: " + e);
    }
  },

  // ═══════════════════════════════════════════════════════════
  // UI Injection — Agent Skill buttons in reader + context menu
  // ═══════════════════════════════════════════════════════════

  _injectedContextMenu: false,
  _skillBusy: false,

  _injectUI() {
    try {
      this._injectReaderToolbar();
      this._injectContextMenu();
      this._hookNoteLinks();
    } catch (_) {}
  },

  _hookedNoteEditors: new WeakSet(),

  // Jump link URL prefix — stored in note <a href> since ProseMirror strips data-* attrs
  _JUMP_PREFIX: "zotero://note/jump",

  _parseJumpUrl(href) {
    if (!href) return null;
    // Match: zotero://note/jump?page=N&target=T&attach=K&x=X&y=Y&w=W&h=H
    // or:    http://127.0.0.1:23119/zotero-pair/jump?page=N&target=T
    const jumpPatterns = ["zotero://note/jump", "/zotero-pair/jump"];
    const isJump = jumpPatterns.some(p => href.includes(p));
    if (!isJump) return null;
    try {
      const qIdx = href.indexOf("?");
      if (qIdx < 0) return null;
      const qs = href.substring(qIdx + 1);
      const params = {};
      for (const pair of qs.split("&")) {
        const [k, v] = pair.split("=");
        params[decodeURIComponent(k)] = decodeURIComponent(v || "");
      }
      const page = parseInt(params.page, 10);
      if (isNaN(page) || page < 1) return null;
      return {
        page,
        target: params.target || "",
        attach: params.attach || "",
        x: params.x || "",
        y: params.y || "",
        w: params.w || "",
        h: params.h || "",
      };
    } catch (_) { return null; }
  },

  _hookNoteLinks() {
    try {
      const win = Zotero.getMainWindow();
      const doc = win.document;
      const self = this;

      const editorFrames = doc.querySelectorAll("iframe#editor-view");
      for (const frame of editorFrames) {
        if (this._hookedNoteEditors.has(frame)) continue;
        try {
          const editorDoc = frame.contentDocument || frame.contentWindow?.document;
          if (!editorDoc || !editorDoc.body) continue;

          editorDoc.addEventListener("click", function (e) {
            let el = e.target;
            while (el && el !== editorDoc.body) {
              if (el.tagName === "A") break;
              el = el.parentElement;
            }
            if (!el || el === editorDoc.body || el.tagName !== "A") return;

            const href = el.getAttribute("href") || el.href || "";
            const jump = self._parseJumpUrl(href);
            if (!jump) return;

            e.preventDefault();
            e.stopPropagation();

            Zotero.debug("[ZoteroPair] note jump: page=" + jump.page + " target=" + jump.target);
            self._executeJump(jump);
          }, true);

          this._hookedNoteEditors.add(frame);
        } catch (_) {}
      }
    } catch (_) {}
  },

  _executeJump(jump) {
    const win = Zotero.getMainWindow();
    let reader = null;

    if (jump.attach) {
      for (const r of Zotero.Reader._readers) {
        try {
          const att = Zotero.Items.get(r.itemID);
          if (att && att.key === jump.attach) { reader = r; break; }
        } catch (_) {}
      }
    }

    if (!reader) reader = this._activeReader();

    if (!reader) {
      try {
        const zp = win.ZoteroPane || Zotero.getActiveZoteroPane();
        const sel = zp.getSelectedItems();
        let parentId = null;
        if (sel.length === 1 && sel[0].isNote()) parentId = sel[0].parentItemID;
        if (parentId) {
          const tabs = win.Zotero_Tabs._tabs;
          for (const t of tabs) {
            if (t.type !== "reader") continue;
            const r = Zotero.Reader.getByTabID(t.id);
            if (!r) continue;
            const att = Zotero.Items.get(r.itemID);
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
      this._showNotification({ headline: "Jump", message: "Open the PDF first, then click the link" });
      return;
    }

    const readerTab = win.Zotero_Tabs._tabs.find(
      t => t.type === "reader" && Zotero.Reader.getByTabID(t.id) === reader
    );
    if (readerTab) win.Zotero_Tabs.select(readerTab.id);

    const pageIndex = jump.page - 1;

    // Precise coordinate jump: scroll to exact PDF position
    if (jump.y) {
      const x = parseFloat(jump.x) || 0;
      const y = parseFloat(jump.y);
      const w = parseFloat(jump.w) || 200;
      const h = parseFloat(jump.h) || 20;
      try {
        reader.navigate({
          position: { pageIndex, rects: [[x, y, x + w, y + h]] }
        });
        Zotero.debug("[ZoteroPair] precise jump: page=" + (pageIndex + 1) + " y=" + y);
        return;
      } catch (_) {}
    }

    // Fallback: page-level navigation + text search
    reader.navigate({ pageIndex });

    if (jump.target) {
      const self = this;
      win.setTimeout(function () {
        self._findAndScrollToText(reader, pageIndex, jump.target);
      }, 300);
    }
  },

  _findAndScrollToText(reader, pageIndex, target) {
    try {
      const pv = reader._internalReader._primaryView;
      const pdfPages = pv._pdfPages;
      const page = pdfPages[pageIndex];
      if (!page || !page.chars) {
        this._searchAndHighlight(reader, target);
        return;
      }

      const chars = page.chars;
      const searchStr = decodeURIComponent(target).toLowerCase();

      // Reconstruct text with spaces at word boundaries
      let text = "";
      const charOffsets = []; // maps text index -> char index
      for (let i = 0; i < chars.length; i++) {
        charOffsets.push(i);
        text += chars[i].c;
        if (chars[i].wordBreakAfter && i < chars.length - 1) {
          text += " ";
          charOffsets.push(-1); // space has no char
        }
      }

      const textLower = text.toLowerCase();
      const idx = textLower.indexOf(searchStr);

      if (idx >= 0) {
        // Map text indices back to char indices for rect computation
        let startCharIdx = -1, endCharIdx = -1;
        for (let ti = idx; ti < idx + searchStr.length; ti++) {
          const ci = charOffsets[ti];
          if (ci < 0) continue;
          if (startCharIdx < 0) startCharIdx = ci;
          endCharIdx = ci;
        }
        if (startCharIdx >= 0 && endCharIdx >= 0) {
          const startChar = chars[startCharIdx];
          const endChar = chars[endCharIdx];
          const rect = [
            Math.min(startChar.rect[0], endChar.rect[0]),
            Math.min(startChar.rect[1], endChar.rect[1]),
            Math.max(startChar.rect[2], endChar.rect[2]),
            Math.max(startChar.rect[3], endChar.rect[3]),
          ];
          reader.navigate({ position: { pageIndex, rects: [rect] } });
          Zotero.debug("[ZoteroPair] text-located jump: '" + target + "' at rect=" + JSON.stringify(rect));
          return;
        }
      }

      // Fallback: use find controller
      this._searchAndHighlight(reader, target);
    } catch (_) {
      this._searchAndHighlight(reader, target);
    }
  },

  _searchAndHighlight(reader, targetId) {
    try {
      const iw = reader._iframeWindow?.wrappedJSObject;
      if (!iw) return;
      const innerFrame = iw.document.querySelector("iframe");
      const innerWin = innerFrame?.contentWindow;
      if (!innerWin) return;
      const ri = innerWin.wrappedJSObject || innerWin;
      const findCtrl = ri.PDFViewerApplication?.findController
        || ri._reader?._primaryView?._findController;
      if (findCtrl) {
        const q = targetId.replace(/([A-Z])([\d])/g, "$1 $2");
        findCtrl.executeCommand("find", {
          query: q, highlightAll: true, caseSensitive: false,
          phraseSearch: false, findPrevious: false,
        });
      }
    } catch (_) {}
  },

  _injectReaderToolbar() {
    const win = Zotero.getMainWindow();
    if (!win) return;
    const doc = win.document;
    this._injectCSS();

    if (doc.getElementById("zp-skill-container")) {
      const reader = this._activeReader();
      doc.getElementById("zp-skill-container").style.display = reader ? "flex" : "none";
      this._updateButtonStates();
      return;
    }

    const self = this;
    const agentOn = this._longPollWaiters.length > 0;
    const reader = this._activeReader();

    const container = doc.createElement("div");
    container.id = "zp-skill-container";
    if (!reader) container.style.display = "none";

    // Status dot + label
    const dot = doc.createElement("div");
    dot.id = "zp-agent-dot";
    dot.className = agentOn ? "connected" : "disconnected";
    dot.title = agentOn ? "Agent connected" : "No agent listening";
    container.appendChild(dot);

    const label = doc.createElement("span");
    label.id = "zp-status-label";
    label.className = agentOn ? "connected" : "disconnected";
    label.textContent = agentOn ? "Agent Ready" : "No Agent";
    container.appendChild(label);

    container.appendChild(this._makeSep(doc));

    // Note navigation buttons
    const navBtns = [
      { id: "zp-btn-catalogue", label: "Catalogue", icon: "\uD83D\uDCD1",
        title: "Show Catalogue", noteTag: "ZP-Catalogue" },
      { id: "zp-btn-notes", label: "Notes", icon: "\uD83D\uDCDD",
        title: "Show Semantic Index", noteTag: "ZP-SemanticIndex" },
    ];

    for (const nb of navBtns) {
      const btn = doc.createElement("button");
      btn.id = nb.id;
      btn.className = "zp-btn-nav";
      btn.title = nb.title;
      btn.textContent = nb.icon + " " + nb.label;
      btn.addEventListener("click", function () { self._toggleDropdown(nb.noteTag, nb.label); });
      container.appendChild(btn);
    }

    container.appendChild(this._makeSep(doc));

    // Agent skill buttons
    const skills = [
      { id: "zp-btn-ingest", label: "Index", icon: "\u26A1",
        title: "Build RAG index", skill: "ingest" },
      { id: "zp-btn-explain", label: "Explain", icon: "\uD83D\uDCA1",
        title: "Explain selected text", skill: "explain" },
      { id: "zp-btn-crop", label: "Figure", icon: "\uD83D\uDDBC\uFE0F",
        title: "Visual analysis", skill: "crop" },
    ];

    for (const sk of skills) {
      const btn = doc.createElement("button");
      btn.id = sk.id;
      btn.className = "zp-btn-skill" + (agentOn && !this._skillBusy ? " enabled" : "");
      btn.title = sk.title;
      btn.disabled = !agentOn || this._skillBusy;
      btn.textContent = sk.icon + " " + sk.label;
      btn.addEventListener("click", function () {
        if (self._skillBusy || self._longPollWaiters.length === 0) return;
        self._skillBusy = true;
        self._updateButtonStates();
        const r = self._activeReader();
        const ps = self._pageState();
        let selectedText = "";
        try { if (r && typeof r.getSelectedText === "function") selectedText = r.getSelectedText() || ""; } catch (_) {}
        self._pushEvent("ui-trigger-skill", {
          skill: sk.skill,
          itemKey: self._lastReaderState?.itemKey || "",
          attachmentKey: self._lastReaderState?.attachmentKey || "",
          title: self._lastReaderState?.title || "",
          page: ps.pageIndex + 1,
          totalPages: ps.totalPages,
          selectedText: selectedText || undefined,
        });
        self._showNotification({ headline: "Agent Dispatched", message: sk.label + " triggered" });
      });
      container.appendChild(btn);
    }

    doc.documentElement.appendChild(container);

    // Create dropdown panel (hidden by default)
    this._createDropdownPanel(doc);

    Zotero.debug("[ZoteroPair] floating skill bar injected");
  },

  _makeSep(doc) {
    const sep = doc.createElement("div");
    sep.className = "zp-separator";
    return sep;
  },

  _createDropdownPanel(doc) {
    if (doc.getElementById("zp-dropdown-panel")) return;
    const panel = doc.createElement("div");
    panel.id = "zp-dropdown-panel";

    const header = doc.createElement("div");
    header.id = "zp-dropdown-header";

    const title = doc.createElement("span");
    title.id = "zp-dropdown-title";
    title.textContent = "Catalogue";
    header.appendChild(title);

    const closeBtn = doc.createElement("button");
    closeBtn.id = "zp-dropdown-close";
    closeBtn.textContent = "\u2715";
    closeBtn.addEventListener("click", () => { panel.classList.remove("visible"); });
    header.appendChild(closeBtn);

    panel.appendChild(header);

    const content = doc.createElement("div");
    content.id = "zp-dropdown-content";
    panel.appendChild(content);

    doc.documentElement.appendChild(panel);

    // Close on outside click
    doc.addEventListener("mousedown", (e) => {
      if (!panel.classList.contains("visible")) return;
      if (panel.contains(e.target)) return;
      const container = doc.getElementById("zp-skill-container");
      if (container && container.contains(e.target)) return;
      panel.classList.remove("visible");
    }, true);
  },

  _toggleDropdown(tag, label) {
    const win = Zotero.getMainWindow();
    const doc = win.document;
    const panel = doc.getElementById("zp-dropdown-panel");
    if (!panel) return;

    const titleEl = doc.getElementById("zp-dropdown-title");
    const contentEl = doc.getElementById("zp-dropdown-content");

    // If already showing this tag, toggle off
    if (panel.classList.contains("visible") && panel.dataset.currentTag === tag) {
      panel.classList.remove("visible");
      return;
    }

    // Load note content
    const noteHtml = this._getIndexNoteHtml(tag);
    if (!noteHtml) {
      this._showNotification({ headline: "Not Found", message: "No " + label + " note. Run Index skill first." });
      return;
    }

    titleEl.textContent = label;

    // Parse HTML safely (XHTML window requires well-formed XML for innerHTML)
    while (contentEl.firstChild) contentEl.removeChild(contentEl.firstChild);
    const parser = new win.DOMParser();
    const parsed = parser.parseFromString(
      "<div xmlns='http://www.w3.org/1999/xhtml'>" + noteHtml + "</div>",
      "application/xhtml+xml"
    );
    const parseError = parsed.querySelector("parsererror");
    if (parseError) {
      // Fallback: parse as text/html and import nodes
      const htmlDoc = parser.parseFromString(noteHtml, "text/html");
      const imported = doc.importNode(htmlDoc.body, true);
      while (imported.firstChild) contentEl.appendChild(imported.firstChild);
    } else {
      const imported = doc.importNode(parsed.documentElement, true);
      while (imported.firstChild) contentEl.appendChild(imported.firstChild);
    }

    panel.dataset.currentTag = tag;
    panel.classList.add("visible");

    // Hook jump links inside the dropdown
    const self = this;
    const links = contentEl.querySelectorAll("a");
    for (const link of links) {
      const href = link.getAttribute("href") || "";
      const jump = self._parseJumpUrl(href);
      if (jump) {
        link.addEventListener("click", function (e) {
          e.preventDefault();
          self._executeJump(jump);
        });
      }
    }
  },

  _getIndexNoteHtml(tag) {
    try {
      const reader = this._activeReader();
      if (!reader) return null;
      const attachItem = Zotero.Items.get(reader.itemID);
      if (!attachItem) return null;
      const parentId = attachItem.parentItemID || attachItem.id;
      const parent = Zotero.Items.get(parentId);
      if (!parent) return null;

      const noteIds = parent.getNotes();
      let candidates = [];
      for (const nid of noteIds) {
        const note = Zotero.Items.get(nid);
        if (!note) continue;
        const tags = note.getTags().map(t => t.tag);
        if (tags.includes(tag)) { candidates.push(note); continue; }
        const title = (note.getNote() || "").substring(0, 100);
        if (tag === "ZP-Catalogue" && title.includes("[ZP-Index] Catalogue")) candidates.push(note);
        if (tag === "ZP-SemanticIndex" && title.includes("[ZP-Index] Semantic Index")) candidates.push(note);
      }
      if (candidates.length === 0) return null;
      candidates.sort((a, b) => b.dateModified.localeCompare(a.dateModified));
      return candidates[0].getNote();
    } catch (_) { return null; }
  },

  _injectContextMenu() {
    if (this._injectedContextMenu) return;
    try {
      const win = Zotero.getMainWindow();
      const menu = win.document.getElementById("zotero-itemmenu");
      if (!menu || win.document.getElementById("zp-ctx-ingest")) return;

      const self = this;
      const sep = win.document.createXULElement("menuseparator");
      sep.id = "zp-ctx-sep";
      menu.appendChild(sep);

      const item = win.document.createXULElement("menuitem");
      item.id = "zp-ctx-ingest";
      item.setAttribute("label", "Zotero Pair: Build RAG Index");
      item.addEventListener("command", function () {
        const selected = Zotero.getActiveZoteroPane().getSelectedItems();
        if (!selected.length) return;
        const keys = selected.filter(i => i.isRegularItem()).map(i => i.key);
        if (!keys.length) return;
        self._pushEvent("ui-trigger-skill", {
          skill: "ingest",
          itemKeys: keys,
          triggeredFrom: "context-menu",
        });
        self._showNotification({
          headline: "Agent Dispatched",
          message: "Ingesting " + keys.length + " item(s)...",
        });
      });
      menu.appendChild(item);

      this._injectedContextMenu = true;
      Zotero.debug("[ZoteroPair] context menu injected");
    } catch (e) {
      Zotero.debug("[ZoteroPair] context menu inject error: " + e);
    }
  },

  _updateButtonStates() {
    try {
      const doc = Zotero.getMainWindow()?.document;
      if (!doc) return;

      const agentOn = this._longPollWaiters.length > 0;

      const dot = doc.getElementById("zp-agent-dot");
      if (dot) {
        dot.className = agentOn ? "connected" : "disconnected";
        dot.title = agentOn ? "Agent connected" : "No agent listening";
      }

      const label = doc.getElementById("zp-status-label");
      if (label) {
        label.textContent = this._skillBusy ? "Working..." : (agentOn ? "Agent Ready" : "No Agent");
        label.className = this._skillBusy ? "connected" : (agentOn ? "connected" : "disconnected");
      }

      for (const id of ["zp-btn-ingest", "zp-btn-explain", "zp-btn-crop"]) {
        const btn = doc.getElementById(id);
        if (!btn) continue;
        const enabled = agentOn && !this._skillBusy;
        btn.disabled = !enabled;
        btn.className = "zp-btn-skill" + (enabled ? " enabled" : "");
      }
    } catch (_) {}
  },

  skillDone(message) {
    this._skillBusy = false;
    this._updateButtonStates();
    if (message) {
      this._showNotification({ headline: "Skill Complete", message });
    }
  },

  // ═══════════════════════════════════════════════════════════
  // Reader Polling + Attention Tracking
  // ═══════════════════════════════════════════════════════════

  _startReaderPolling() {
    const self = this;
    this._pollTimer = Components.classes["@mozilla.org/timer;1"]
      .createInstance(Components.interfaces.nsITimer);
    this._pollTimer.initWithCallback({
      notify() {
        self._refreshReaderState();
        self._hookSelectionEvents();
        self._injectUI();
      }
    }, 2000, Components.interfaces.nsITimer.TYPE_REPEATING_SLACK);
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
      if (!state.active) {
        if (this._lastReaderState?.active) {
          this._flushDwell();
          this._dwellCurrent = null;
          this._pushEvent("reader-close", {});
          this._hookedReaderTabId = null;
        }
        this._lastReaderState = state;
        return;
      }
      const prev = this._lastReaderState;
      const pageChanged = prev?.page !== state.page;
      const itemChanged = prev?.itemKey !== state.itemKey;

      if (!prev?.active) {
        this._pushEvent("reader-open", { itemKey: state.itemKey, title: state.title, page: state.page });
      } else if (itemChanged) {
        this._pushEvent("reader-switch", { from: prev.itemKey, to: state.itemKey, title: state.title });
        this._hookedReaderTabId = null;
      } else if (pageChanged) {
        this._pushEvent("page-change", { itemKey: state.itemKey, from: prev.page, to: state.page });
      }

      if (pageChanged || itemChanged || !prev?.active) {
        this._flushDwell();
        const pk = state.itemKey + ":" + state.page;
        this._pageVisitCount[pk] = (this._pageVisitCount[pk] || 0) + 1;
        this._dwellCurrent = { itemKey: state.itemKey, page: state.page, since: Date.now() };
      }
      this._lastReaderState = state;
    } catch (_) {}
  },

  // ═══════════════════════════════════════════════════════════
  // Reader State
  // ═══════════════════════════════════════════════════════════

  async _getReaderState() {
    try {
      const win = Zotero.getMainWindow();
      if (!win?.Zotero_Tabs) return { active: false };
      const tabs = win.Zotero_Tabs;
      if (tabs.selectedType !== "reader") return { active: false, selectedTab: tabs.selectedType };

      const reader = Zotero.Reader.getByTabID(tabs.selectedID);
      if (!reader) return { active: false };
      await reader._initPromise;

      const attachmentItem = Zotero.Items.get(reader.itemID);
      if (!attachmentItem) return { active: false };
      const parentItem = attachmentItem.parentItem || attachmentItem;

      let page = null, totalPages = null, selectedText = "";

      try {
        if (typeof reader.getSelectedText === "function") selectedText = reader.getSelectedText() || "";
      } catch (_) {}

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
          const iw = reader._iframeWindow?.wrappedJSObject;
          const sr = iw?._reader?._primaryView?._selectionRanges;
          if (sr?.length) selectedText = sr.map(r => r.text || "").join(" ");
        } catch (_) {}
      }

      let annotationCount = 0;
      try { annotationCount = attachmentItem.getAnnotations().length; } catch (_) {}

      const openTabs = [];
      try {
        for (const tab of tabs._tabs) {
          if (tab.type !== "reader") continue;
          const r = Zotero.Reader.getByTabID(tab.id);
          if (!r) continue;
          const att = Zotero.Items.get(r.itemID);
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
      if (visualChanged) {
        this._lastVisualHash = visualHash;
        this._lastScreenshotCache = null;
      }

      return {
        active: true,
        tabId: tabs.selectedID,
        itemKey: parentItem.key,
        attachmentKey: attachmentItem.key,
        title: parentItem.getField("title") || "Untitled",
        creators: this._fmtCreators(parentItem),
        date: parentItem.getField("date") || "",
        page, totalPages,
        selectedText: selectedText || null,
        annotationCount,
        visualHash,
        visualChanged,
        attention: { dwellMs, visitCount },
        openTabs,
      };
    } catch (e) {
      Zotero.debug("[ZoteroPair] reader state error: " + e);
      return { active: false, error: String(e) };
    }
  },

  // ═══════════════════════════════════════════════════════════
  // Snapshot (lightweight DB query)
  // ═══════════════════════════════════════════════════════════

  async _captureSnapshot(params) {
    const maxItems = parseInt(params.maxItems || "20");
    const fullTextChars = parseInt(params.fullTextChars || "3000");
    const reader = await this._getReaderState();

    let library = "", collection = null, collectionKey = null;
    try {
      const zp = Zotero.getActiveZoteroPane();
      if (zp) {
        const sc = zp.getSelectedCollection();
        if (sc) { collection = sc.name; collectionKey = sc.key; library = sc.library?.name || "My Library"; }
        else { library = "My Library"; }
      }
    } catch (_) {}

    let selectedItems = [];
    try {
      const zp = Zotero.getActiveZoteroPane();
      if (zp) selectedItems = zp.getSelectedItems().filter(i => i.isRegularItem()).map(i => this._itemView(i));
    } catch (_) {}

    let visibleItems = [];
    if (collectionKey) {
      try {
        const zp = Zotero.getActiveZoteroPane();
        const sc = zp?.getSelectedCollection();
        if (sc) {
          const rows = await Zotero.DB.queryAsync(
            `SELECT itemID FROM collectionItems JOIN items USING (itemID) JOIN itemTypes USING (itemTypeID)
             WHERE collectionID = ? AND typeName NOT IN ('attachment','note','annotation')
             ORDER BY dateAdded DESC LIMIT ?`,
            [sc.id, maxItems]
          );
          if (rows.length) {
            const items = await Zotero.Items.getAsync(rows.map(r => r.itemID));
            visibleItems = items.filter(Boolean).map(i => this._itemView(i));
          }
        }
      } catch (_) {
        try {
          const sc = Zotero.getActiveZoteroPane()?.getSelectedCollection();
          if (sc) {
            const items = await sc.getChildItems();
            visibleItems = items.filter(i => i.isRegularItem()).slice(0, maxItems).map(i => this._itemView(i));
          }
        } catch (_) {}
      }
    }

    let annotations = [], fullTextExcerpt = null;
    const focusKey = reader.active ? reader.itemKey : selectedItems[0]?.key;
    if (focusKey) {
      try {
        const item = Zotero.Items.getByLibraryAndKey(1, focusKey);
        if (item) {
          annotations = await this._getAnnotations(item);
          fullTextExcerpt = await this._getFullText(item, fullTextChars);
        }
      } catch (_) {}
    }

    return {
      timestamp: new Date().toISOString(), plugin: "zotero-pair",
      library, collection, collectionKey,
      reader, selectedItems, visibleItems, annotations, fullTextExcerpt,
    };
  },

  // ═══════════════════════════════════════════════════════════
  // Item Detail (with related items)
  // ═══════════════════════════════════════════════════════════

  async _getItemDetail(key) {
    const item = Zotero.Items.getByLibraryAndKey(1, key);
    if (!item) throw new Error("Item not found: " + key);

    const view = this._itemView(item);
    const annotations = await this._getAnnotations(item);
    const fullText = await this._getFullText(item, 50000);
    const children = [];

    if (item.isRegularItem()) {
      for (const att of Zotero.Items.get(item.getAttachments())) {
        children.push({
          key: att.key, type: att.itemType,
          title: att.getField("title") || att.attachmentFilename || "Untitled",
          contentType: att.attachmentContentType || null,
        });
      }
      for (const note of Zotero.Items.get(item.getNotes())) {
        children.push({
          key: note.key, type: "note",
          content: (note.getNote() || "").substring(0, 500).replace(/<[^>]+>/g, ""),
        });
      }
    }

    let relatedItems = [];
    try {
      for (const rk of (item.relatedItems || [])) {
        const ri = Zotero.Items.getByLibraryAndKey(item.libraryID, rk);
        if (ri?.isRegularItem()) {
          relatedItems.push({
            key: ri.key, title: ri.getField("title") || "Untitled",
            creators: this._fmtCreators(ri), date: ri.getField("date") || "",
          });
        }
      }
    } catch (_) {}

    return { item: view, annotations, fullText, children, relatedItems };
  },

  // ═══════════════════════════════════════════════════════════
  // Context — sliding text window
  // ═══════════════════════════════════════════════════════════

  async _getContext(params) {
    const windowChars = parseInt(params.chars || "2000");
    const ri = await this._readerInternals();
    if (!ri) return { active: false };

    const att = Zotero.Items.get(ri.reader.itemID);
    if (!att) return { active: false };
    const parent = att.parentItem || att;

    const cacheFile = Zotero.Fulltext.getItemCacheFile(att);
    if (!cacheFile || !(await IOUtils.exists(cacheFile.path))) {
      return { active: true, itemKey: parent.key, context: null, reason: "No fulltext indexed" };
    }
    const fullText = await IOUtils.readUTF8(cacheFile.path);
    if (!fullText) return { active: true, itemKey: parent.key, context: null, reason: "Empty cache" };

    const ps = this._pageState();
    const charsPerPage = Math.floor(fullText.length / ps.totalPages);
    const start = Math.max(0, ps.pageIndex * charsPerPage - Math.floor(windowChars / 4));
    const end = Math.min(fullText.length, start + windowChars);

    let selectedText = "";
    try { if (typeof ri.reader.getSelectedText === "function") selectedText = ri.reader.getSelectedText() || ""; } catch (_) {}

    const pk = parent.key + ":" + (ps.pageIndex + 1);
    let dwellMs = this._dwellMap[pk] || 0;
    if (this._dwellCurrent?.itemKey === parent.key && this._dwellCurrent?.page === (ps.pageIndex + 1))
      dwellMs += Date.now() - this._dwellCurrent.since;

    return {
      active: true,
      itemKey: parent.key,
      title: parent.getField("title") || "Untitled",
      page: ps.pageIndex + 1, totalPages: ps.totalPages,
      selectedText: selectedText || null,
      context: fullText.substring(start, end),
      contextRange: { startChar: start, endChar: end, totalChars: fullText.length },
      attention: { dwellMs, visitCount: this._pageVisitCount[pk] || 0 },
    };
  },

  // ═══════════════════════════════════════════════════════════
  // Screenshot (page-specific canvas capture)
  // ═══════════════════════════════════════════════════════════

  async _getScreenshot(params) {
    const ri = await this._readerInternals();
    if (!ri) return { active: false };
    const att = Zotero.Items.get(ri.reader.itemID);
    const parent = att?.parentItem || att;
    const ps = this._pageState();

    const currentHash = (parent?.key || "") + ":" + (ps.pageIndex + 1);
    if (!params.force && this._lastScreenshotCache?.hash === currentHash && this._lastScreenshotCache?.image) {
      return {
        active: true, itemKey: parent?.key || "",
        title: parent?.getField?.("title") || "Untitled",
        page: ps.pageIndex + 1, hasImage: true, cached: true,
        image: this._lastScreenshotCache.image,
      };
    }

    let dataUrl = null;
    try {
      const innerFrame = ri.iw.document.querySelector("iframe");
      const doc = innerFrame?.contentDocument || innerFrame?.contentWindow?.document || ri.iw.document;
      const pageNum = ps.pageIndex + 1;

      const cropViewport = params.crop === "viewport";
      let canvas = doc.querySelector('.page[data-page-number="' + pageNum + '"] canvas');
      if (!canvas) {
        const all = doc.querySelectorAll("canvas");
        let maxA = 0;
        for (const c of all) { const a = c.width * c.height; if (a > maxA) { maxA = a; canvas = c; } }
      }
      if (canvas && canvas.width > 10) {
        const maxDim = parseInt(params.maxDim || "1200");
        if (cropViewport) {
          const vc = doc.getElementById("viewerContainer");
          if (vc) {
            const pageEl = canvas.closest(".page");
            if (pageEl) {
              const vcRect = vc.getBoundingClientRect();
              const pgRect = pageEl.getBoundingClientRect();
              const relTop = Math.max(0, vcRect.top - pgRect.top);
              const relBot = Math.min(pgRect.height, vcRect.bottom - pgRect.top);
              const visH = relBot - relTop;
              if (visH > 10) {
                const scaleX = canvas.width / pgRect.width;
                const scaleY = canvas.height / pgRect.height;
                const sx = 0, sy = Math.round(relTop * scaleY);
                const sw = canvas.width, sh = Math.round(visH * scaleY);
                const outScale = Math.min(1, maxDim / Math.max(sw, sh));
                const tmp = doc.createElement("canvas");
                tmp.width = Math.round(sw * outScale);
                tmp.height = Math.round(sh * outScale);
                tmp.getContext("2d").drawImage(canvas, sx, sy, sw, sh, 0, 0, tmp.width, tmp.height);
                dataUrl = tmp.toDataURL("image/png");
              }
            }
          }
        }
        if (!dataUrl) {
          const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
          if (scale < 1) {
            const tmp = doc.createElement("canvas");
            tmp.width = Math.round(canvas.width * scale);
            tmp.height = Math.round(canvas.height * scale);
            tmp.getContext("2d").drawImage(canvas, 0, 0, tmp.width, tmp.height);
            dataUrl = tmp.toDataURL("image/png");
          } else {
            dataUrl = canvas.toDataURL("image/png");
          }
        }
      }
    } catch (e) { Zotero.debug("[ZoteroPair] screenshot err: " + e); }

    if (dataUrl) {
      this._lastScreenshotCache = { hash: currentHash, image: dataUrl };
    }

    return {
      active: true, itemKey: parent?.key || "",
      title: parent?.getField?.("title") || "Untitled",
      page: ps.pageIndex + 1, hasImage: !!dataUrl, cached: false, image: dataUrl,
    };
  },

  // ═══════════════════════════════════════════════════════════
  // HACK 1: PDF Outline / Table of Contents
  // ═══════════════════════════════════════════════════════════

  async _getOutline() {
    const ri = await this._readerInternals();
    if (!ri) return { active: false };
    const att = Zotero.Items.get(ri.reader.itemID);
    const parent = att?.parentItem || att;

    const outline = ri.pv._outline;
    const ps = this._pageState();

    function flattenOutline(items, depth) {
      if (!items) return [];
      const out = [];
      for (const item of items) {
        out.push({
          title: item.title || "",
          pageIndex: item.pageIndex ?? null,
          depth,
        });
        if (item.items?.length) out.push(...flattenOutline(item.items, depth + 1));
      }
      return out;
    }

    return {
      active: true,
      itemKey: parent.key,
      title: parent.getField("title") || "Untitled",
      currentPage: ps.pageIndex + 1,
      totalPages: ps.totalPages,
      outline: flattenOutline(outline, 0),
    };
  },

  // ═══════════════════════════════════════════════════════════
  // HACK 2: Per-page text extraction with bounding boxes
  //   Uses _pdfPages[n].chars for character-level coordinates
  // ═══════════════════════════════════════════════════════════

  async _getPageText(params) {
    const ri = await this._readerInternals();
    if (!ri) return { active: false };
    const att = Zotero.Items.get(ri.reader.itemID);
    const parent = att?.parentItem || att;
    const ps = this._pageState();

    // page param is 1-indexed (matches displayed page number); convert to 0-indexed for array access
    const targetPage = params.page ? (parseInt(params.page) - 1) : ps.pageIndex;
    const pdfPage = ri.pv._pdfPages?.[targetPage];
    if (!pdfPage) return { active: true, page: targetPage + 1, error: "Page not loaded" };

    const chars = pdfPage.chars || [];
    const viewBox = pdfPage.viewBox || [0, 0, 612, 792];

    // Build word-level spans from character-level data using wordBreakAfter
    const words = [];
    let cw = { text: "", rect: null, ci: 0 };

    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (!cw.rect) {
        cw = { text: ch.c, rect: [...ch.rect], ci: i };
      } else {
        cw.text += ch.c;
        cw.rect[0] = Math.min(cw.rect[0], ch.rect[0]);
        cw.rect[1] = Math.min(cw.rect[1], ch.rect[1]);
        cw.rect[2] = Math.max(cw.rect[2], ch.rect[2]);
        cw.rect[3] = Math.max(cw.rect[3], ch.rect[3]);
      }
      if (ch.wordBreakAfter || i === chars.length - 1) {
        if (cw.text.trim()) {
          words.push({ text: cw.text.trim(), rect: cw.rect, charIndex: cw.ci });
        }
        cw = { text: "", rect: null, ci: 0 };
      }
    }

    // Build line-level spans by grouping words with similar Y coordinates
    const lines = [];
    let currentLine = { text: "", rect: null, words: [] };
    const LINE_THRESHOLD = 3; // PDF units tolerance for same-line detection

    for (const w of words) {
      if (!currentLine.rect) {
        currentLine = { text: w.text, rect: [...w.rect], words: [w] };
      } else if (Math.abs(w.rect[1] - currentLine.rect[1]) < LINE_THRESHOLD) {
        currentLine.text += " " + w.text;
        currentLine.rect[2] = w.rect[2];
        currentLine.words.push(w);
      } else {
        lines.push({ text: currentLine.text, rect: currentLine.rect });
        currentLine = { text: w.text, rect: [...w.rect], words: [w] };
      }
    }
    if (currentLine.text) lines.push({ text: currentLine.text, rect: currentLine.rect });

    const fullPageText = lines.map(l => l.text).join("\n");

    return {
      active: true,
      itemKey: parent.key,
      page: targetPage + 1,
      totalPages: ps.totalPages,
      viewBox,
      charCount: chars.length,
      wordCount: words.length,
      lineCount: lines.length,
      text: fullPageText,
      lines: params.detail === "lines" ? lines : undefined,
      words: params.detail === "words" ? words : undefined,
    };
  },

  // ═══════════════════════════════════════════════════════════
  // HACK 3: Citation overlays from Zotero's modified PDF.js
  //   Each citation has bounding boxes and reference metadata
  // ═══════════════════════════════════════════════════════════

  async _getCitations(params) {
    const ri = await this._readerInternals();
    if (!ri) return { active: false };
    const att = Zotero.Items.get(ri.reader.itemID);
    const parent = att?.parentItem || att;
    const ps = this._pageState();

    const targetPage = params.page !== undefined ? (parseInt(params.page) - 1) : null;
    const pdfPages = ri.pv._pdfPages || [];
    const citations = [];

    const processPage = (pageIdx) => {
      const page = pdfPages[pageIdx];
      if (!page?.overlays) return;
      for (const k of Object.keys(page.overlays)) {
        const o = page.overlays[k];
        if (o.type !== "citation") continue;
        const wordText = (o.word || []).map(c => c.c || "").join("");
        citations.push({
          page: pageIdx + 1,
          text: wordText,
          rect: o.position?.rects?.[0] || null,
          rects: o.position?.rects || [],
          references: (o.references || []).map(ref => {
            const out = { text: wordText };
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
      processPage(targetPage);
    } else {
      for (const k of Object.keys(pdfPages)) processPage(parseInt(k));
    }

    return {
      active: true,
      itemKey: parent.key,
      title: parent.getField("title") || "Untitled",
      totalPages: ps.totalPages,
      citationCount: citations.length,
      citations,
    };
  },

  // ═══════════════════════════════════════════════════════════
  // HACK 4: Annotations Map — all annotations with PDF coordinates
  // ═══════════════════════════════════════════════════════════

  async _getAnnotationsMap(params) {
    const ri = await this._readerInternals();
    if (!ri) return { active: false };
    const att = Zotero.Items.get(ri.reader.itemID);
    const parent = att?.parentItem || att;
    const ps = this._pageState();

    // Read from Zotero's internal annotation state (has precise positions)
    const annos = ri.pv._annotations || [];
    const targetPage = params.page !== undefined ? (parseInt(params.page) - 1) : null;

    const mapped = [];
    for (const a of annos) {
      const pi = a.position?.pageIndex;
      if (targetPage !== null && pi !== targetPage) continue;
      mapped.push({
        id: a.id || "",
        type: a.type || "",
        color: a.color || "",
        text: (a.text || "").substring(0, 500),
        comment: (a.comment || "").substring(0, 500),
        page: (pi ?? -1) + 1,
        pageLabel: a.pageLabel || "",
        position: a.position || null,
        tags: a.tags || [],
        dateModified: a.dateModified || "",
      });
    }

    return {
      active: true,
      itemKey: parent.key,
      currentPage: ps.pageIndex + 1,
      totalPages: ps.totalPages,
      annotationCount: mapped.length,
      annotations: mapped,
    };
  },

  // ═══════════════════════════════════════════════════════════
  // HACK 5: PDF Search via chars array with bounding boxes
  //   Searches through _pdfPages[].chars for exact positions
  // ═══════════════════════════════════════════════════════════

  async _searchPdf(params) {
    const ri = await this._readerInternals();
    if (!ri) return { active: false };
    const att = Zotero.Items.get(ri.reader.itemID);
    const parent = att?.parentItem || att;

    const query = params.query.toLowerCase();
    const maxResults = parseInt(params.maxResults || "50");
    const navigate = params.navigate !== false;
    const pdfPages = ri.pv._pdfPages || [];
    const matches = [];

    const pageKeys = Object.keys(pdfPages).map(Number).sort((a, b) => a - b);
    for (const pi of pageKeys) {
      if (matches.length >= maxResults) break;
      const chars = pdfPages[pi]?.chars;
      if (!chars?.length) continue;

      // Build searchable text with wordBreakAfter spaces
      let text = "";
      const textToChar = []; // textIndex -> charIndex (or -1 for inserted spaces)
      for (let ci = 0; ci < chars.length; ci++) {
        textToChar.push(ci);
        text += chars[ci].c;
        if (chars[ci].wordBreakAfter && ci < chars.length - 1) {
          textToChar.push(-1);
          text += " ";
        }
      }

      const lowerText = text.toLowerCase();
      let idx = lowerText.indexOf(query);
      while (idx !== -1 && matches.length < maxResults) {
        // Find first and last real char indices in the match span
        let startCI = -1, endCI = -1;
        for (let ti = idx; ti < idx + query.length && ti < textToChar.length; ti++) {
          const ci = textToChar[ti];
          if (ci >= 0) { if (startCI < 0) startCI = ci; endCI = ci; }
        }

        if (startCI >= 0 && endCI >= 0) {
          const sr = chars[startCI].rect, er = chars[endCI].rect;
          const rect = [
            Math.min(sr[0], er[0]), Math.min(sr[1], er[1]),
            Math.max(sr[2], er[2]), Math.max(sr[3], er[3]),
          ];
          const ctxS = Math.max(0, idx - 40);
          const ctxE = Math.min(text.length, idx + query.length + 40);
          matches.push({
            page: pi + 1,
            text: text.substring(idx, idx + query.length),
            context: text.substring(ctxS, ctxE),
            rect,
            charIndex: startCI,
          });
        }
        idx = lowerText.indexOf(query, idx + 1);
      }
    }

    // Navigate to first match if requested
    if (navigate && matches.length > 0) {
      const first = matches[0];
      ri.reader.navigate({ pageIndex: first.page - 1 });
      this._pushEvent("search-navigate", { query: params.query, page: first.page, matchCount: matches.length });
    }

    this._pushEvent("search", { query: params.query, matchCount: matches.length });

    return {
      active: true,
      itemKey: parent.key,
      title: parent.getField("title") || "Untitled",
      query: params.query,
      matchCount: matches.length,
      matches,
    };
  },

  // (WebSocket removed — using HTTP long-poll instead, stable on Zotero.Server)

  // ═══════════════════════════════════════════════════════════
  // Viewport — precise scroll position for intelligent crop
  // ═══════════════════════════════════════════════════════════

  async _getViewport() {
    const ri = await this._readerInternals();
    if (!ri) return { active: false };
    const att = Zotero.Items.get(ri.reader.itemID);
    const parent = att?.parentItem || att;
    const ps = this._pageState();

    let viewState = null, scrollInfo = null;
    try {
      viewState = ri.pv._viewState || null;
    } catch (_) {}

    try {
      const innerFrame = ri.iw.document.querySelector("iframe");
      const innerDoc = innerFrame?.contentDocument || innerFrame?.contentWindow?.document;
      if (innerDoc) {
        const vc = innerDoc.getElementById("viewerContainer");
        if (vc) {
          scrollInfo = {
            scrollTop: vc.scrollTop,
            scrollHeight: vc.scrollHeight,
            clientHeight: vc.clientHeight,
            scrollLeft: vc.scrollLeft,
            scrollWidth: vc.scrollWidth,
            clientWidth: vc.clientWidth,
            scrollPercent: Math.round((vc.scrollTop / (vc.scrollHeight - vc.clientHeight)) * 100),
          };
        }
      }
    } catch (_) {}

    let visiblePages = [];
    try {
      const pdfViewer = ri.pv.pdfViewer || ri.pv._pdfViewer;
      const vp = pdfViewer?._getVisiblePages?.() || pdfViewer?.getVisiblePages?.();
      if (vp?.views) {
        visiblePages = vp.views.map(v => ({
          pageIndex: v.id - 1,
          visiblePercent: Math.round((v.percent || 0)),
        }));
      }
    } catch (_) {}

    return {
      active: true,
      itemKey: parent.key,
      currentPage: ps.pageIndex + 1,
      totalPages: ps.totalPages,
      viewState,
      scroll: scrollInfo,
      visiblePages,
    };
  },

  // ═══════════════════════════════════════════════════════════
  // Knowledge Graph — related items, tag co-occurrence, history
  // ═══════════════════════════════════════════════════════════

  async _getGraph(params) {
    const key = params.key;
    let item;
    if (key) {
      item = Zotero.Items.getByLibraryAndKey(1, key);
    } else {
      const reader = this._activeReader();
      if (reader) {
        const att = Zotero.Items.get(reader.itemID);
        item = att?.parentItem || att;
      }
    }
    if (!item?.isRegularItem?.()) return { error: "No regular item found" };

    const related = [];
    try {
      for (const rk of (item.relatedItems || [])) {
        const ri = Zotero.Items.getByLibraryAndKey(item.libraryID, rk);
        if (ri?.isRegularItem()) {
          related.push({
            key: ri.key, title: ri.getField("title") || "Untitled",
            creators: this._fmtCreators(ri), date: ri.getField("date") || "",
          });
        }
      }
    } catch (_) {}

    const tags = item.getTags().map(t => t.tag);
    let tagSiblings = [];
    if (tags.length > 0) {
      try {
        const placeholders = tags.map(() => "?").join(",");
        const rows = await Zotero.DB.queryAsync(
          "SELECT DISTINCT it.itemID FROM itemTags it " +
          "JOIN tags t ON it.tagID = t.tagID " +
          "WHERE t.name IN (" + placeholders + ") AND it.itemID != ? LIMIT 20",
          [...tags, item.id]
        );
        for (const row of rows) {
          try {
            const si = Zotero.Items.get(row.itemID);
            if (si?.isRegularItem()) {
              tagSiblings.push({
                key: si.key,
                title: si.getField("title") || "Untitled",
                sharedTags: si.getTags().map(t => t.tag).filter(t => tags.includes(t)),
              });
            }
          } catch (_) {}
        }
      } catch (_) {}
    }

    let collections = [];
    try {
      for (const cid of item.getCollections()) {
        const col = Zotero.Collections.get(cid);
        if (col) collections.push({ key: col.key, name: col.name });
      }
    } catch (_) {}

    let history = null;
    try {
      history = {
        dateAdded: item.dateAdded,
        dateModified: item.dateModified,
      };
      const pk = item.key;
      let totalDwell = 0, pagesVisited = 0;
      for (const k of Object.keys(this._dwellMap)) {
        if (k.startsWith(pk + ":")) { totalDwell += this._dwellMap[k]; pagesVisited++; }
      }
      history.totalDwellMs = totalDwell;
      history.pagesVisited = pagesVisited;
    } catch (_) {}

    return {
      itemKey: item.key,
      title: item.getField("title") || "Untitled",
      tags,
      related,
      tagSiblings,
      collections,
      history,
    };
  },

  // ═══════════════════════════════════════════════════════════
  // UI Notification — inject toast into Zotero's UI
  // ═══════════════════════════════════════════════════════════

  _showNotification(body) {
    try {
      const pw = new Zotero.ProgressWindow();
      pw.changeHeadline(body.headline || "Zotero Pair");
      pw.addDescription(body.message);
      pw.show();
      pw.startCloseTimer(parseInt(body.timeout || "4000"));
      return { ok: true, message: body.message };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  },

  // ═══════════════════════════════════════════════════════════
  // Ingest: O(n) single-pass extraction + note write-back
  // ═══════════════════════════════════════════════════════════

  async _getCollectionDetail(params) {
    let col = null;
    const source = params.source || "";

    if (params.key) {
      col = Zotero.Collections.getByLibraryAndKey(1, params.key) || Zotero.Collections.get(params.key);
    }

    if (!col && source !== "reader") {
      try { col = Zotero.getActiveZoteroPane()?.getSelectedCollection() || null; } catch (_) {}
    }

    if (!col && source !== "sidebar") {
      const reader = this._activeReader();
      if (reader) {
        await reader._initPromise;
        const att = Zotero.Items.get(reader.itemID);
        const parent = att?.parentItem || att;
        if (parent) {
          const colIds = parent.getCollections();
          if (colIds?.length) col = Zotero.Collections.get(colIds[0]);
        }
      }
    }

    if (!col) return { error: "No active collection. Select one in the sidebar, or pass --key." };

    let items = [];
    try {
      items = await col.getChildItems();
    } catch (_) {
      try { items = col.getChildItems(); } catch (_) {}
    }

    const regularItems = (items || []).filter(i => i && typeof i.isRegularItem === "function" && i.isRegularItem());
    const itemViews = [];

    for (const item of regularItems) {
      let hasIndex = false;
      try {
        for (const nid of item.getNotes()) {
          const n = Zotero.Items.get(nid);
          if (n?.getNoteTitle()?.startsWith("[ZP-Index]")) {
            hasIndex = true;
            break;
          }
        }
      } catch (_) {}

      const itemCols = item.getCollections().map(cid => {
        const c = Zotero.Collections.get(cid);
        return c ? { key: c.key, name: c.name } : null;
      }).filter(Boolean);

      itemViews.push({
        key: item.key,
        itemType: item.itemType,
        title: item.getField("title") || "Untitled",
        creators: this._fmtCreators(item),
        date: item.getField("date") || "",
        tags: item.getTags().map(t => t.tag),
        hasIndex,
        collections: itemCols,
      });
    }

    return {
      collectionKey: col.key,
      collectionName: col.name,
      source: params.key ? "explicit" : (col === (Zotero.getActiveZoteroPane()?.getSelectedCollection?.() || null) ? "sidebar" : "reader"),
      itemCount: itemViews.length,
      items: itemViews,
    };
  },

  async _ingestRead(params) {
    const key = params.key;
    let reader, att, parent;

    if (key) {
      parent = Zotero.Items.getByLibraryAndKey(1, key);
      if (!parent) return { error: "Item not found: " + key };
      if (parent.isRegularItem()) {
        const pdfs = Zotero.Items.get(parent.getAttachments())
          .filter(a => a.attachmentContentType === "application/pdf");
        att = pdfs[0] || null;
      } else if (parent.isAttachment()) {
        att = parent;
        parent = att.parentItem || att;
      }
    } else {
      reader = this._activeReader();
      if (!reader) return { error: "No active reader and no ?key= provided" };
      await reader._initPromise;
      att = Zotero.Items.get(reader.itemID);
      parent = att?.parentItem || att;
    }
    if (!parent) return { error: "No parent item" };

    const meta = {
      key: parent.key,
      title: parent.getField("title") || "Untitled",
      creators: this._fmtCreators(parent),
      date: parent.getField("date") || "",
      abstract: parent.getField("abstractNote") || "",
      doi: parent.getField("DOI") || "",
      url: parent.getField("url") || "",
      tags: parent.getTags().map(t => t.tag),
      itemType: parent.itemType,
    };

    let pages = [], outline = [], totalPages = 0;

    if (att) {
      const ri = reader ? await this._readerInternals() : null;
      const pv = ri?.pv;

      if (pv?._pdfPages) {
        const pdfPages = pv._pdfPages;
        const pageKeys = Object.keys(pdfPages).map(Number).sort((a, b) => a - b);
        totalPages = pageKeys.length;

        for (const pi of pageKeys) {
          const chars = pdfPages[pi]?.chars;
          if (!chars?.length) { pages.push({ page: pi + 1, text: "" }); continue; }

          let text = "";
          for (let ci = 0; ci < chars.length; ci++) {
            text += chars[ci].c;
            if (chars[ci].wordBreakAfter && ci < chars.length - 1) text += " ";
          }

          const citationTexts = [];
          const overlays = pdfPages[pi]?.overlays;
          if (overlays) {
            for (const ok of Object.keys(overlays)) {
              const o = overlays[ok];
              if (o.type === "citation") {
                citationTexts.push((o.word || []).map(c => c.c || "").join(""));
              }
            }
          }

          pages.push({
            page: pi + 1,
            text: text.trim(),
            citations: citationTexts.length ? citationTexts : undefined,
          });
        }

        if (pv._outline) {
          const flatten = (items, depth) => {
            if (!items) return [];
            const out = [];
            for (const item of items) {
              out.push({ title: item.title || "", pageIndex: item.pageIndex ?? null, depth });
              if (item.items?.length) out.push(...flatten(item.items, depth + 1));
            }
            return out;
          };
          outline = flatten(pv._outline, 0);
        }
      }

      if (!pages.length) {
        const cacheFile = Zotero.Fulltext.getItemCacheFile(att);
        if (cacheFile && await IOUtils.exists(cacheFile.path)) {
          const fullText = await IOUtils.readUTF8(cacheFile.path);
          if (fullText) {
            pages = [{ page: 1, text: fullText }];
            totalPages = 1;
          }
        }
      }
    }

    const existingNotes = [];
    try {
      for (const nid of parent.getNotes()) {
        const n = Zotero.Items.get(nid);
        if (!n) continue;
        const title = n.getNoteTitle() || "";
        const tags = n.getTags().map(t => t.tag);
        existingNotes.push({ key: n.key, title, tags, isAgentNote: tags.includes("Agent-Summary") });
      }
    } catch (_) {}

    const annotations = await this._getAnnotations(parent);

    return {
      meta,
      totalPages,
      outline,
      pages,
      annotations,
      existingNotes,
    };
  },

  async _ingestWrite(body) {
    const parentKey = body.parentKey;
    const parent = Zotero.Items.getByLibraryAndKey(1, parentKey);
    if (!parent) return { error: "Parent item not found: " + parentKey };

    const prefix = body.prefix || "[ZP-Index]";
    const tag = body.tag || "Agent-Summary";

    if (body.deleteExisting) {
      try {
        for (const nid of parent.getNotes()) {
          const n = Zotero.Items.get(nid);
          if (!n) continue;
          const title = n.getNoteTitle() || "";
          if (title.startsWith(prefix)) {
            await n.eraseTx();
          }
        }
      } catch (_) {}
    }

    const created = [];
    for (const noteSpec of body.notes) {
      const note = new Zotero.Item("note");
      note.libraryID = parent.libraryID;
      note.parentID = parent.id;
      note.setNote(noteSpec.html);
      note.addTag(tag);
      if (noteSpec.extraTags) {
        for (const t of noteSpec.extraTags) note.addTag(t);
      }
      await note.saveTx();
      created.push({ key: note.key, title: note.getNoteTitle() });
    }

    this._pushEvent("ingest-write", {
      parentKey, prefix, count: created.length,
      noteKeys: created.map(c => c.key),
    });

    return { ok: true, parentKey, prefix, tag, created };
  },

  // ═══════════════════════════════════════════════════════════
  // Helpers
  // ═══════════════════════════════════════════════════════════

  _itemView(item) {
    return {
      key: item.key, itemType: item.itemType,
      title: item.getField("title") || "Untitled",
      creators: this._fmtCreators(item),
      date: item.getField("date") || "",
      abstract: item.getField("abstractNote") || null,
      doi: item.getField("DOI") || null,
      url: item.getField("url") || null,
      tags: item.getTags().map(t => t.tag),
      dateAdded: item.dateAdded,
    };
  },

  _fmtCreators(item) {
    try {
      const c = item.getCreators();
      if (!c?.length) return "";
      return c.map(x => [x.firstName, x.lastName].filter(Boolean).join(" ") || x.name || "").join(", ");
    } catch (_) { return ""; }
  },

  async _getAnnotations(item) {
    const out = [];
    try {
      let pdfs = [];
      if (item.isRegularItem())
        pdfs = Zotero.Items.get(item.getAttachments()).filter(a => a.attachmentContentType === "application/pdf");
      else if (item.isAttachment() && item.attachmentContentType === "application/pdf")
        pdfs = [item];
      for (const pdf of pdfs) {
        for (const anno of pdf.getAnnotations()) {
          out.push({
            key: anno.key, type: anno.annotationType,
            text: anno.annotationText || "", comment: anno.annotationComment || "",
            color: anno.annotationColor || "", page: anno.annotationPageLabel || "",
            sortIndex: anno.annotationSortIndex || "",
          });
        }
      }
    } catch (_) {}
    out.sort((a, b) => (a.sortIndex || "").localeCompare(b.sortIndex || ""));
    return out;
  },

  async _getFullText(item, maxChars) {
    try {
      let pdf = null;
      if (item.isRegularItem())
        pdf = Zotero.Items.get(item.getAttachments()).find(a => a.attachmentContentType === "application/pdf");
      else if (item.isAttachment() && item.attachmentContentType === "application/pdf")
        pdf = item;
      if (!pdf) return null;
      const cf = Zotero.Fulltext.getItemCacheFile(pdf);
      if (!cf || !(await IOUtils.exists(cf.path))) return null;
      const t = await IOUtils.readUTF8(cf.path);
      return t ? (t.length > maxChars ? t.substring(0, maxChars) + "…" : t) : null;
    } catch (_) { return null; }
  },
};
