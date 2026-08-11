export interface PageState {
  pageIndex: number;
  totalPages: number;
}

export interface ReaderInternals {
  reader: ZoteroReader;
  iw: ReaderIframeWindow;
  pv: PrimaryView;
  ir: InternalReader;
}

export interface JumpParams {
  page: number;
  target: string;
  attach: string;
  x: string;
  y: string;
  w: string;
  h: string;
}

export interface LongPollWaiter {
  resolve: (() => void) | null;
  timer: NsITimer | null;
}

export interface EventPayload {
  type: string;
  timestamp: string;
  [key: string]: unknown;
}

export interface DwellEntry {
  itemKey: string;
  page: number;
  since: number;
}

export interface ButtonConfig {
  id: string;
  label: string;
  skill: string;
  prompt: string;
  showWhen?: string;
  children?: ButtonConfig[];
}

export interface NotifyBody {
  message: string;
  headline?: string;
  timeout?: string;
}

export type Params = Record<string, string>;

/**
 * Shared state and method contract for ZoteroPair modules.
 * Each module receives this as `self` to avoid circular imports.
 */
export interface ZPContext {
  id: string | null;
  version: string | null;
  rootURI: string | null;
  _notifierID: string | null;
  _pollTimer: NsITimer | null;
  _lastReaderState: Record<string, unknown> | null;
  _eventBuffer: EventPayload[];
  _maxBufferSize: number;
  _hookedReaderTabId: string | null;
  _dwellMap: Record<string, number>;
  _dwellCurrent: DwellEntry | null;
  _pageVisitCount: Record<string, number>;
  _longPollWaiters: LongPollWaiter[];
  _lastVisualHash: string | null;
  _lastScreenshotCache: { hash: string; image: string } | null;
  _cssInjected: boolean;
  _injectedContextMenu: boolean;
  _skillBusy: boolean;
  _hookedNoteEditors: WeakSet<Element>;
  _currentPaperIndexed: boolean;
  _lastAgentPollTime: number;
  _config: { buttons: ButtonConfig[] };

  // Methods that modules may call on each other
  _pushEvent(type: string, data: Record<string, unknown>): void;
  _activeReader(): ZoteroReader | null;
  _readerInternals(): Promise<ReaderInternals | null>;
  _pageState(): PageState;
  _getReaderState(): Promise<Record<string, unknown>>;
  _refreshReaderState(): Promise<void>;
  _hookSelectionEvents(): void;
  _injectUI(): void;
  _injectCSS(): void;
  _flushDwell(): void;
  _isAgentConnected(): boolean;
  _isCurrentPaperIndexed(): boolean;
  _showNotification(body: NotifyBody): { ok: boolean; message?: string; error?: string };
  _updateButtonStates(): void;
  _itemView(item: ZoteroItem): Record<string, unknown>;
  _getAnnotations(item: ZoteroItem): Promise<Array<Record<string, unknown>>>;
  _getFullText(item: ZoteroItem, maxChars: number): Promise<string | null>;
  _json(data: unknown): [number, string, string];
  _ep(path: string, methods: string[], handler: (this: ZPContext, req: EndpointRequest) => Promise<EndpointResponse> | EndpointResponse): void;
  _unregisterEndpoints(): void;
  _executeJump(jump: JumpParams): void;
  _triggerSkill(skill: string, prompt: string, label: string): void;
  _getIndexNoteHtml(tag: string): string | null;
  _loadConfig(): void;
  _saveConfig(): void;
  _captureSnapshot(params: Params): Promise<unknown>;
  _getItemDetail(key: string): Promise<unknown>;
  _getContext(params: Params): Promise<unknown>;
  _getScreenshot(params: Params): Promise<unknown>;
  _getOutline(): Promise<unknown>;
  _getPageText(params: Params): Promise<unknown>;
  _getCitations(params: Params): Promise<unknown>;
  _getAnnotationsMap(params: Params): Promise<unknown>;
  _searchPdf(params: { query: string; maxResults?: string; navigate?: boolean }): Promise<unknown>;
  _getViewport(): Promise<unknown>;
  _getGraph(params: Params): Promise<unknown>;
  _getCollectionDetail(params: Params): Promise<unknown>;
  _ingestRead(params: Params): Promise<unknown>;
  _ingestPages(params: Params): Promise<unknown>;
  _ingestWrite(body: Record<string, unknown>): Promise<unknown>;
  skillDone(message: string): void;
}
