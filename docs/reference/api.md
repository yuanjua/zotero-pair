# REST API

Base: `http://127.0.0.1:23119/zotero-pair` (port from `extensions.zotero.httpServer.port`; override with `ZOTERO_BASE_URL`). All responses JSON. Errors: HTTP 4xx/5xx with `{"error": "..."}`.

You normally don't call these directly — the [CLI](/reference/cli) and SDK wrap them, and add offline fallbacks. They are documented for people building their own tooling on top of the addon.

## GET

| Endpoint | Params | Returns |
|----------|--------|---------|
| `/status` | — | Version, connection status, endpoints, waiter count |
| `/reader` | — | Item key, title, page, totalPages, selectedText, attention |
| `/tabs` | — | `{tabs: [{id, label, icon?}]}` — the custom note tabs last pushed by `zp` (empty until it has run) |
| `/snapshot` | `maxItems`, `fullTextChars` | Collections, items, notes, reader state |
| `/item` | `key` | Metadata, annotations, fulltext, related items |
| `/context` | `chars` (default 2000) | Sliding text window around viewport |
| `/screenshot` | `crop`, `maxDim`, `force` | Base64 PNG; cached via visual hash |
| `/outline` | — | PDF bookmarks array |
| `/pagetext` | `page`, `detail` (lines\|words) | Text with bounding boxes |
| `/citations` | `page` | Citation overlays with coordinates |
| `/annotations-map` | `page` | Annotations with PDF coordinates |
| `/viewport` | — | Scroll offsets, scale, visible pages |
| `/graph` | `key` | Tag-sharing siblings, collections, history |
| `/collection` | `key`, `source` | Items with `hasIndex`, `collections[]`; sidebar-first |
| `/ingest` | `key` | Meta, outline, pages[{text, citations}], existingNotes |
| `/ingest-pages` | `from`, `to` (max 8 pages per call), `key` | Page text and citations for a page range |
| `/capture-page` | `page` or `pages` (list/range), `maxDim` (default 1200) | Base64 PNG of any page, rendered off-screen — the reader's viewport is never moved |
| `/collections` | — | All collections with item counts |
| `/library-search` | `query`, `tag`, `author`, `limit` | Library items matching title/author/tag |
| `/pdf-path` | `key` (default: active reader) | Item key, attachment key, local PDF path, content type |
| `/read-note` | `key`, `prefix` (default `[ZP-Index]`), `all=true` | Child notes whose title starts with `prefix` (HTML, text, tags, version); latest version only unless `all=true` |
| `/jump` | `page`, `target`, `attach`, `x`, `y`, `w`, `h` | Navigate the reader (the handler behind `zotero://note/jump` links) |
| `/events` | `since` (epoch ms; default: the last 20 events) | Buffered events newer than `since`: `{events: [...], bufferSize}`. A snapshot, not a long-poll — clients poll it (`zp watch` does) |

## POST

| Endpoint | Body | Effect |
|----------|------|--------|
| `/navigate` | `{page}` | Jump to page (1-indexed) |
| `/annotate` | `{text, comment, color, page, type}` | Create annotation |
| `/search` | `{query, maxResults, navigate}` | Search text; return matches with rects |
| `/notify` | `{headline, message, timeout}` | Toast notification |
| `/open-tab` | `{index}` (0-based, reader tabs only) or `{tabId}` | Switch to an open reader tab |
| `/tabs` | `{tabs: [{id, label, icon?}]}` — custom note tabs in config order | Replace the registry the toolbar uses for button numbers, labels and icons; the open reader updates at once. Sent by `zp` after `tab add/remove` and note writes, so you rarely call it yourself |
| `/ingest-write` | `{parentKey, prefix, tag, deleteExisting, notes[]}` | Create child notes |
| `/skill-done` | `{skill, message}` | Signal completion; clear `_skillBusy` |

## Collection Resolution Order

1. `key` param → explicit
2. `getSelectedCollection()` → sidebar (default)
3. `parentItem.getCollections()[0]` → reader paper

Override with `source=sidebar` or `source=reader`.

## Event Types

Events are flat objects `{type, timestamp, ...fields}` kept in a ring buffer in the addon.

| Type | Fields |
|------|--------|
| `reader-open` / `reader-switch` / `reader-close` | `itemKey`, `title`, `page` / `from`, `to`, `title` / — |
| `page-change` | `itemKey`, `from`, `to` (page changed through navigation) |
| `scroll-page` | `itemKey`, `from`, `to` (page changed by scrolling, debounced) |
| `text-select` | `itemKey`, `page`, `text` |
| `tab-select` / `tab-open` / `tab-close` | `tabId` |
| `tab-switch` | `tabId`, `title` (after `/open-tab`) |
| `annotation-add` / `annotation-modify` | `key`, `type`, `text`, `comment`, `page` |
| `item-add` / `item-modify` | `itemIds` |
| `navigate`, `annotate`, `search`, `search-navigate`, `ingest-write` | echoes of what the API itself just did |
| `ui-trigger-skill` | `skill` (path of a skill file), `itemKeys`, `triggeredFrom` — emitted by the item context-menu entry **Zotero Pair: Build RAG Index** |

::: tip Arbitrary code execution
There is deliberately **no** endpoint that evaluates arbitrary code in the addon. `zp exec` exists only for developers and goes through the separately-installed [Debug Bridge](/guide/development), not through this API.
:::
