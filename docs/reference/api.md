# REST API

Base: `http://127.0.0.1:23119/zotero-pair`. All responses JSON. Errors: HTTP 4xx/5xx with `{"error": "..."}`.

## GET

| Endpoint | Params | Returns |
|----------|--------|---------|
| `/status` | — | Version, connection status, endpoints, waiter count |
| `/reader` | — | Item key, title, page, totalPages, selectedText, attention |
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
| `/events` | `wait` (seconds) | Long-poll; returns `{events: [...]}` |

## POST

| Endpoint | Body | Effect |
|----------|------|--------|
| `/navigate` | `{page}` | Jump to page (1-indexed) |
| `/annotate` | `{text, comment, color, page, type}` | Create annotation |
| `/search` | `{query, maxResults, navigate}` | Search text; return matches with rects |
| `/notify` | `{headline, message, timeout}` | Toast notification |
| `/exec` | `{code}` | JS eval in Zotero runtime; returns `{ok, result}` |
| `/ingest-write` | `{parentKey, prefix, tag, deleteExisting, notes[]}` | Create child notes |
| `/skill-done` | `{skill, message}` | Signal completion; clear `_skillBusy` |

## Collection Resolution Order

1. `key` param → explicit
2. `getSelectedCollection()` → sidebar (default)
3. `parentItem.getCollections()[0]` → reader paper

Override with `source=sidebar` or `source=reader`.

## Event Types

| Type | Fields |
|------|--------|
| `page-change` | `page`, `totalPages` |
| `text-select` | `text`, `page` |
| `reader-open` | `itemKey`, `title` |
| `ui-trigger-skill` | `skill` (`ingest`\|`explain`\|`crop`), `data` |
| `annotation-add` | `key`, `page`, `text` |
