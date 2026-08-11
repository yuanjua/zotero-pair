import type { ZPContext, Params } from "./types.js";
import { parseParams } from "./helpers.js";

const ENDPOINT_PATHS = [
  "/zotero-pair/status", "/zotero-pair/reader", "/zotero-pair/snapshot",
  "/zotero-pair/item", "/zotero-pair/context", "/zotero-pair/events",
  "/zotero-pair/screenshot", "/zotero-pair/outline", "/zotero-pair/pagetext",
  "/zotero-pair/citations", "/zotero-pair/annotations-map", "/zotero-pair/viewport",
  "/zotero-pair/graph", "/zotero-pair/navigate", "/zotero-pair/annotate",
  "/zotero-pair/search", "/zotero-pair/notify", "/zotero-pair/exec",
  "/zotero-pair/ingest", "/zotero-pair/ingest-pages", "/zotero-pair/ingest-write",
  "/zotero-pair/skill-done", "/zotero-pair/jump", "/zotero-pair/collection",
  "/zotero-pair/config",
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

  self._ep("/zotero-pair/events", ["GET"], async function (this: ZPContext, req: EndpointRequest) {
    const params = parseParams(req);
    const since = params.since ? parseInt(params.since) : 0;
    const timeout = parseInt(params.timeout || "30000");
    this._lastAgentPollTime = Date.now();

    const events = since
      ? this._eventBuffer.filter((e) => new Date(e.timestamp).getTime() > since)
      : this._eventBuffer.slice(-20);

    if (events.length > 0) return this._json({ events, bufferSize: this._eventBuffer.length });

    return new Promise<EndpointResponse>((resolve) => {
      const timer = Components.classes["@mozilla.org/timer;1"]
        .createInstance(Components.interfaces.nsITimer) as NsITimer;
      const waiter = { resolve: null as (() => void) | null, timer };
      waiter.resolve = () => {
        timer.cancel();
        const idx = this._longPollWaiters.indexOf(waiter);
        if (idx >= 0) this._longPollWaiters.splice(idx, 1);
        const fresh = since
          ? this._eventBuffer.filter((e) => new Date(e.timestamp).getTime() > since)
          : this._eventBuffer.slice(-5);
        resolve(this._json({ events: fresh, bufferSize: this._eventBuffer.length }));
      };
      this._longPollWaiters.push(waiter);
      timer.initWithCallback(
        { notify() { waiter.resolve?.(); } },
        timeout,
        Components.interfaces.nsITimer.TYPE_ONE_SHOT,
      );
    });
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
    const anno = {
      type: body.type || "highlight",
      color: body.color || "#ffff00",
      pageLabel: String(pageIndex + 1),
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

  self._ep("/zotero-pair/exec", ["POST"], async function (this: ZPContext, req: EndpointRequest) {
    const body = typeof req.data === "string" ? JSON.parse(req.data) : req.data;
    if (!body.code) return [400, "application/json", JSON.stringify({ error: "code required" })];
    try {
      const fn = new Function("Zotero", "ZoteroPair", body.code);
      const result = await fn(Zotero, this);
      return this._json({ ok: true, result: result !== undefined ? String(result).substring(0, 5000) : null });
    } catch (e: unknown) {
      return [500, "application/json", JSON.stringify({ error: String(e), stack: (e as Error).stack })];
    }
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
    this._pushEvent("skill-done", { skill: body.skill || "", message: body.message || "" });
    return this._json({ ok: true });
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

  // GET/POST config (button customization)
  self._ep("/zotero-pair/config", ["GET", "POST"], async function (this: ZPContext, req: EndpointRequest) {
    if (req.method === "POST") {
      const body = typeof req.data === "string" ? JSON.parse(req.data) : req.data;
      if (body.buttons && Array.isArray(body.buttons)) {
        this._config.buttons = body.buttons.map((b: Record<string, unknown>) => ({
          id: String(b.id || ""), label: String(b.label || ""),
          skill: String(b.skill || ""), prompt: String(b.prompt || ""),
          showWhen: b.showWhen ? String(b.showWhen) : undefined,
          children: Array.isArray(b.children) ? b.children.map((c: Record<string, unknown>) => ({
            id: String(c.id || ""), label: String(c.label || ""),
            skill: String(c.skill || ""), prompt: String(c.prompt || ""),
          })) : undefined,
        }));
        this._saveConfig();
        try {
          const el = Zotero.getMainWindow()?.document?.getElementById("zp-skill-container");
          if (el) el.remove();
        } catch (_) {}
      }
      return this._json({ ok: true, buttons: this._config.buttons });
    }
    return this._json({ buttons: this._config.buttons });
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
