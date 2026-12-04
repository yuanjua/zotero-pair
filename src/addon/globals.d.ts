/* Minimal type declarations for Zotero runtime globals. */

declare namespace Components {
  const classes: Record<string, { createInstance(iface: unknown): unknown }>;
  const interfaces: {
    nsITimer: { TYPE_ONE_SHOT: number; TYPE_REPEATING_SLACK: number };
    [k: string]: unknown;
  };
}

declare const Services: {
  scriptloader: { loadSubScript(url: string): void };
};

declare const IOUtils: {
  exists(path: string): Promise<boolean>;
  readUTF8(path: string): Promise<string>;
};

declare namespace Zotero {
  /** Published by init() so developers can inspect the live instance via the Debug Bridge (see docs/guide/development.md). */
  let ZoteroPair: unknown;
  const version: string;
  function debug(msg: string): void;
  function logError(e: unknown): void;
  function getMainWindow(): ZoteroWindow | null;
  function getActiveZoteroPane(): ZoteroPane | null;

  namespace Prefs {
    /** `global: true` takes a full key ("extensions.zotero-pair.x") instead of one relative to extensions.zotero. */
    function get(key: string, global?: boolean): unknown;
    function set(key: string, value: string | number | boolean, global?: boolean): void;
  }

  namespace Server {
    const Endpoints: Record<string, new () => ZoteroEndpoint>;
  }

  namespace Notifier {
    function registerObserver(
      observer: { notify(event: string, type: string, ids: number[]): void },
      types: string[],
      id: string,
    ): string;
    function unregisterObserver(id: string): void;
  }

  namespace Reader {
    function getByTabID(tabId: string): ZoteroReader | null;
    const _readers: ZoteroReader[];
  }

  namespace Items {
    function get(id: number | number[]): ZoteroItem | ZoteroItem[];
    function getByLibraryAndKey(libraryID: number, key: string): ZoteroItem | null;
    function getAsync(ids: number[]): Promise<(ZoteroItem | null)[]>;
  }

  namespace Collections {
    function get(id: number | string): ZoteroCollection | null;
    function getByLibraryAndKey(libraryID: number, key: string): ZoteroCollection | null;
    function getByLibrary(libraryID: number, recursive?: boolean): ZoteroCollection[];
  }

  namespace Libraries {
    function getAll(): Array<{ libraryID: number; name: string }>;
  }

  namespace Annotations {
    function saveFromJSON(attachment: ZoteroItem, data: Record<string, unknown>): Promise<ZoteroItem>;
  }

  namespace DataObjectUtilities {
    function generateKey(): string;
  }

  namespace DB {
    function queryAsync(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
  }

  namespace Fulltext {
    function getItemCacheFile(item: ZoteroItem): { path: string } | null;
  }

  class ProgressWindow {
    changeHeadline(text: string): void;
    addDescription(text: string): void;
    show(): void;
    startCloseTimer(ms: number): void;
  }

  class Item {
    constructor(type: string);
    key: string;
    id: number;
    libraryID: number;
    parentID: number;
    parentItemID: number;
    parentItem: ZoteroItem | null;
    itemType: string;
    dateAdded: string;
    dateModified: string;
    attachmentContentType: string;
    attachmentFilename: string;
    annotationType: string;
    annotationText: string;
    annotationComment: string;
    annotationColor: string;
    annotationPageLabel: string;
    annotationSortIndex: string;
    relatedItems: string[];
    itemID: number;
    getField(field: string): string;
    getCreators(): Array<{ firstName?: string; lastName?: string; name?: string }>;
    getTags(): Array<{ tag: string }>;
    getAttachments(): number[];
    getNotes(): number[];
    getAnnotations(): ZoteroItem[];
    getCollections(): number[];
    isRegularItem(): boolean;
    isAttachment(): boolean;
    isAnnotation(): boolean;
    isNote(): boolean;
    getNote(): string;
    setNote(html: string): void;
    getNoteTitle(): string;
    addTag(tag: string): void;
    saveTx(): Promise<void>;
    eraseTx(): Promise<void>;
  }
}

type ZoteroItem = Zotero.Item;

interface ZoteroEndpoint {
  supportedMethods: string[];
  supportedDataTypes?: string[];
  permitBookmarklet: boolean;
  init(req: EndpointRequest): Promise<EndpointResponse>;
}

interface EndpointRequest {
  method?: string;
  searchParams?: URLSearchParams | [string, string][];
  query?: Record<string, string>;
  data?: Record<string, unknown>;
}

type EndpointResponse = [number, string, string] | void;

interface ZoteroTab {
  id: string;
  type: string;
  title?: string;
}

interface ZoteroTabs {
  selectedID: string;
  selectedType: string;
  _tabs: ZoteroTab[];
  select(id: string): void;
}

interface ZoteroPane {
  getSelectedItems(): ZoteroItem[];
  getSelectedCollection(): ZoteroCollection | null;
}

interface ZoteroWindow extends Window {
  Zotero_Tabs: ZoteroTabs;
  ZoteroPane?: ZoteroPane;
  DOMParser: typeof DOMParser;
  setTimeout(fn: () => void, ms: number): number;
}

interface ZoteroReader {
  itemID: number;
  _initPromise: Promise<void>;
  _iframeWindow?: ReaderIframeWindow & { wrappedJSObject?: ReaderIframeWindow };
  _internalReader?: InternalReader;
  navigate(location: NavigateLocation): void;
  getSelectedText?(): string;
}

interface ReaderIframeWindow {
  _reader?: InternalReader;
  document: Document;
}

interface InternalReader {
  _state?: ReaderState;
  _primaryView?: PrimaryView;
}

interface ReaderState {
  primaryViewState?: { pageIndex?: number };
  primaryViewStats?: { pageIndex?: number; pagesCount?: number };
  primary?: { pageIndex?: number; pagesCount?: number };
}

interface PrimaryView {
  _pdfPages?: Record<number, PdfPage>;
  _pdfDocument?: PdfDocument;
  pdfDocument?: PdfDocument;
  _outline?: OutlineItem[];
  _annotations?: InternalAnnotation[];
  _findController?: FindController;
  _viewState?: unknown;
  _selectionRanges?: Array<{ text?: string }>;
  pdfViewer?: PdfViewer;
  _pdfViewer?: PdfViewer;
}

interface PdfDocument {
  getPage(pageNumber: number): Promise<PdfDocPage>;
}

interface PdfDocPage {
  getViewport(options: { scale: number }): { width: number; height: number };
  render(options: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): { promise: Promise<void> };
}

interface PdfPage {
  chars?: PdfChar[];
  overlays?: Record<string, PdfOverlay>;
  viewBox?: number[];
}

interface PdfChar {
  c: string;
  rect: [number, number, number, number];
  wordBreakAfter?: boolean;
}

interface PdfOverlay {
  type: string;
  word?: Array<{ c?: string }>;
  position?: { rects?: number[][] };
  references?: Array<{ key?: string; title?: string; doi?: string; url?: string }>;
}

interface OutlineItem {
  title?: string;
  pageIndex?: number;
  items?: OutlineItem[];
}

interface InternalAnnotation {
  id?: string;
  type?: string;
  color?: string;
  text?: string;
  comment?: string;
  pageLabel?: string;
  tags?: string[];
  dateModified?: string;
  position?: { pageIndex?: number; rects?: number[][] };
}

interface FindController {
  executeCommand(cmd: string, params: Record<string, unknown>): void;
}

interface PdfViewer {
  _getVisiblePages?(): { views?: Array<{ id: number; percent?: number }> };
  getVisiblePages?(): { views?: Array<{ id: number; percent?: number }> };
}

interface NavigateLocation {
  pageIndex?: number;
  annotationID?: string;
  position?: { pageIndex?: number; rects?: number[][] };
}

interface ZoteroCollection {
  id: number;
  key: string;
  name: string;
  parentID?: number | null;
  parentKey?: string | null;
  libraryID?: number;
  library?: { name?: string };
  getChildItems(): ZoteroItem[] | Promise<ZoteroItem[]>;
}

interface NsITimer {
  cancel(): void;
  initWithCallback(
    callback: { notify(): void },
    delay: number,
    type: number,
  ): void;
}
