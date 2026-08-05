# How It Works

## Endpoint Registration

The addon registers HTTP endpoints via `Zotero.Server.Endpoints` on the existing server at `localhost:23119`. This is the same server the Zotero Connector uses — no additional process required.

Each endpoint is a path under `/zotero-pair/`:

```js
this._ep("/zotero-pair/reader", ["GET"], async function (req) {
  return this._json(this._getReaderState());
});
```

Read operations are GET; write operations are POST with JSON bodies.

## Reader State Pipeline

When an agent calls `npx zotero-pair reader`, the addon:

1. Gets the selected tab via `Zotero.getMainWindow().Zotero_Tabs.selectedID`
2. Retrieves the reader instance: `Zotero.Reader.getByTabID(tabID)`
3. Reads the item via `Zotero.Items.get(reader.itemID)`
4. Extracts page index from the PDF viewer state
5. Calls `reader.getSelectedText()` for any user selection
6. Collects per-page dwell time from the attention tracker

The response is a JSON snapshot: item key, title, page number, total pages, selected text, and attention data.

## PDF.js Bridge

The addon accesses Zotero's internal PDF.js through the reader iframe:

```
reader._iframeWindow.wrappedJSObject._reader._primaryView
  ├── _pdfPages[n]       # structured page data
  │   ├── chars[]         # character array with rect, font, size
  │   ├── overlays[]      # citation/reference overlays
  │   └── viewBox         # page dimensions [0,0,w,h]
  ├── _pages[n]           # rendered page objects
  │   └── _originalPage.pdfPage  # pdf.js page proxy (operator list access)
  ├── _outline            # document TOC
  └── _findController     # internal search
```

The `pagetext` endpoint exposes `chars[]` data aggregated into lines or words with bounding boxes. The `citations` endpoint exposes `overlays[]`. The operator list (via `pdfPage.getOperatorList()`) enables image detection — opcodes 85-87 indicate raster images.

## Event System

User actions (page navigation, text selection, reader tab changes, toolbar button clicks) are buffered in `_eventBuffer[]` (capped at 500 entries). The `/events` endpoint implements HTTP long-polling:

1. Agent calls `GET /events?wait=30`
2. If buffer has events, they're flushed immediately
3. If empty, the request hangs via a Promise that resolves when new events arrive or timeout expires
4. The agent processes events and re-polls

Active long-poll waiters are tracked in `_longPollWaiters[]`. While any waiter is connected, the UI widget shows "Agent Ready" (green dot). The `_skillBusy` flag controls per-button loading state during skill execution.

## Collection Resolution

The `/collection` endpoint resolves the target collection with this priority:

1. `key` parameter → `Zotero.Collections.getByLibraryAndKey(1, key)`
2. Sidebar selection → `Zotero.getActiveZoteroPane().getSelectedCollection()`
3. Reader paper → `parentItem.getCollections()[0]`

The `source` query parameter (`sidebar` or `reader`) skips steps to force a specific resolution path. The response includes `source` indicating which path was taken, and each item includes a `collections[]` array showing all collection memberships.

## Note Ingestion Pipeline

The `/ingest` endpoint extracts:
- Item metadata (title, creators, date, abstract, DOI, tags)
- Document outline from `_primaryView._outline`
- Per-page text from `chars[]`, concatenated into reading order
- Citation data from `overlays[]`
- Existing notes (for duplicate detection via `[ZP-Index]` prefix)

The agent generates two HTML notes (Catalogue and Semantic Index) and writes them back via `/ingest-write`, which:
1. Resolves the parent item
2. Optionally deletes existing `[ZP-Index]` notes (`deleteExisting: true`)
3. Creates child note items via `new Zotero.Item('note')`
4. Applies tags (`Agent-Summary` + per-note extra tags)
5. Saves via `item.saveTx()`

Hyperlinks use `zotero://note/jump?page=N&target=LABEL&y=Y` — a custom URL scheme that Zotero's note editor handles by navigating the PDF reader to the specified page and scroll position.

## UI Widget

The addon injects a floating toolbar into the reader via `DOMParser` (required for Zotero's XHTML window context). Buttons emit `ui-trigger-skill` events with short skill names (`ingest`, `explain`, `crop`). Button state is controlled by `_skillBusy` and long-poll connection status.
