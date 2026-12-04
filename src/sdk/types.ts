/**
 * Typed return shapes for every SDK method.
 * Ground-truth for testing and tool development.
 */

// ── Connection ──

export interface PingResult {
  plugin: string;
  version: string;
  zoteroVersion: string;
  connected: boolean;
}

// ── Focus ──

export interface ReaderTab {
  index: number;
  tabId: string;
  selected: boolean;
  itemKey?: string;
  title: string;
  unloaded?: boolean;
}

export interface ReaderState {
  active: boolean;
  tabId?: string;
  itemKey?: string;
  attachmentKey?: string;
  title?: string;
  creators?: string;
  date?: string;
  page?: number;
  totalPages?: number;
  selectedText?: string | null;
  annotationCount?: number;
  visualHash?: string;
  visualChanged?: boolean;
  attention?: { dwellMs: number; visitCount: number };
  openTabs?: ReaderTab[];
  selectedTab?: string;
  error?: string;
}

export interface ContextResult {
  active: boolean;
  itemKey?: string;
  title?: string;
  page?: number;
  totalPages?: number;
  selectedText?: string | null;
  context?: string | null;
  reason?: string;
  attention?: { dwellMs: number; visitCount: number };
}

export interface ScreenshotResult {
  active: boolean;
  itemKey?: string;
  title?: string;
  page?: number;
  totalPages?: number;
  hasImage: boolean;
  cached?: boolean;
  image?: string | null;
}

// ── Paper ──

export interface OutlineEntry {
  title: string;
  pageIndex: number | null;
  depth: number;
}

export interface OutlineResult {
  active: boolean;
  itemKey?: string;
  title?: string;
  currentPage?: number;
  totalPages?: number;
  outline?: OutlineEntry[];
}

export interface ExistingNote {
  key: string;
  title: string;
  tags: string[];
  isAgentNote: boolean;
  version?: number;
}

export interface AnnotationInfo {
  key: string;
  type: string;
  text: string;
  comment: string;
  color: string;
  page: string;
  sortIndex?: string;
}

export interface OverviewResult {
  meta: {
    key: string;
    title: string;
    creators: string;
    date: string;
    abstract: string;
    doi: string;
    url: string;
    tags: string[];
    itemType: string;
  };
  totalPages: number;
  outline: OutlineEntry[];
  annotations: AnnotationInfo[];
  existingNotes: ExistingNote[];
  error?: string;
}

export interface PageContent {
  page: number;
  text: string;
  citations?: string[];
}

export interface ReadPagesResult {
  itemKey: string;
  from: number;
  to: number;
  totalPages: number;
  hasMore: boolean;
  pages: PageContent[];
  /** Requested pages the reader has not loaded (PDF.js keeps only pages near the viewport). */
  notLoaded?: number[];
  error?: string;
}

export interface PageTextResult {
  active: boolean;
  itemKey?: string;
  page: number;
  totalPages?: number;
  viewBox?: number[];
  charCount?: number;
  wordCount?: number;
  lineCount?: number;
  text?: string;
  lines?: Array<{ text: string; rect: number[] }>;
  words?: Array<{ text: string; rect: number[]; charIndex: number }>;
  error?: string;
}

export interface SearchMatch {
  page: number;
  text: string;
  context: string;
  rect: number[];
  charIndex: number;
}

export interface SearchResult {
  active: boolean;
  itemKey?: string;
  title?: string;
  query: string;
  matchCount: number;
  matches: SearchMatch[];
}

export interface AnnotationMapEntry {
  id: string;
  type: string;
  color: string;
  text: string;
  comment: string;
  page: number;
  pageLabel: string;
  position: unknown;
  tags: Array<{ tag: string }>;
  dateModified: string;
}

export interface AnnotationsMapResult {
  active: boolean;
  itemKey?: string;
  currentPage?: number;
  totalPages?: number;
  annotationCount: number;
  annotations: AnnotationMapEntry[];
}

export interface ViewportResult {
  active: boolean;
  itemKey?: string;
  currentPage?: number;
  totalPages?: number;
  viewState?: unknown;
  scroll?: {
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    scrollLeft: number;
    scrollWidth: number;
    clientWidth: number;
    scrollPercent: number;
  } | null;
  visiblePages?: Array<{ pageIndex: number; visiblePercent: number }>;
}

export interface GraphRelated {
  key: string;
  title: string;
  creators: string;
  date: string;
}

export interface GraphSibling {
  key: string;
  title: string;
  sharedTags: string[];
}

export interface GraphResult {
  itemKey: string;
  title: string;
  tags: string[];
  related: GraphRelated[];
  tagSiblings: GraphSibling[];
  collections?: Array<{ key: string; name: string }>;
  history?: { dateAdded: string; dateModified: string; totalDwellMs: number; pagesVisited: number };
  error?: string;
}

export interface CollectionItem {
  key: string;
  itemType: string;
  title: string;
  creators: string;
  date: string;
  tags: string[];
  hasIndex: boolean;
  collections?: Array<{ key: string; name: string }>;
}

export interface CollectionResult {
  collectionKey: string;
  collectionName: string;
  source: string;
  itemCount: number;
  items: CollectionItem[];
  error?: string;
}

export interface CollectionSummary {
  key: string;
  name: string;
  libraryID: number;
  libraryName: string;
  parentKey: string | null;
  itemCount: number;
  indexedCount: number;
}

export interface CollectionsListResult {
  count: number;
  collections: CollectionSummary[];
  error?: string;
}

export interface LibrarySearchItem {
  key: string;
  itemType: string;
  title: string;
  creators: string;
  date: string;
  doi: string | null;
  tags: string[];
  hasIndex: boolean;
}

export interface LibrarySearchResult {
  query: string;
  tag: string | null;
  author: string | null;
  count: number;
  items: LibrarySearchItem[];
  error?: string;
}

export interface ItemChild {
  key: string;
  type: string;
  title?: string;
  content?: string;
  contentType?: string;
}

export interface ItemDetailResult {
  item: {
    key: string;
    itemType: string;
    title: string;
    creators: string;
    date: string;
    abstract: string | null;
    doi: string | null;
    url: string | null;
    tags: string[];
    dateAdded: string;
  };
  annotations: AnnotationInfo[];
  fullText?: string | null;
  children: ItemChild[];
  relatedItems: GraphRelated[];
}

export interface ReadNoteEntry {
  key: string;
  title: string;
  baseTitle: string;
  version: number;
  html: string;
  text: string;
  charCount: number;
  dateModified: string;
  tags?: string[];
}

export interface ReadNoteResult {
  itemKey: string;
  title: string;
  prefix: string;
  totalVersions: number;
  notes: ReadNoteEntry[];
}

export interface CapturePageResult {
  active: boolean;
  itemKey?: string;
  title?: string;
  page?: number;
  totalPages?: number;
  hasImage?: boolean;
  image?: string | null;
  pageCount?: number;
  pages?: Array<{ page: number; hasImage: boolean; image: string | null }>;
  error?: string;
}

// ── Actions ──

export interface WriteNoteSpec {
  html: string;
  extraTags?: string[];
}

export interface WriteResult {
  ok: boolean;
  parentKey: string;
  prefix: string;
  tag: string;
  created: Array<{ key: string; title: string; version: number }>;
  error?: string;
}

/** A custom note tab as the reader toolbar needs it (see `TabConfig` in config.ts). */
export interface TabMeta {
  id: string;
  label: string;
  /** Emoji / short label shown on the toolbar button; absent = numbered by position. */
  icon?: string;
}

export interface TabsResult {
  ok?: boolean;
  count?: number;
  tabs: TabMeta[];
}

export interface OkResult {
  ok: boolean;
  page?: number;
  key?: string;
  message?: string;
  tabId?: string;
  title?: string;
  error?: string;
}

export interface EventPayload {
  type: string;
  timestamp: string;
  [key: string]: unknown;
}

export interface EventsResult {
  events: EventPayload[];
  bufferSize: number;
}
