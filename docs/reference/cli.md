# CLI Commands

`npx zotero-pair <command> [options]` — all pages 1-indexed, all output JSON.

## Read

| Command | Description |
|---------|-------------|
| `status` | Plugin version, connection status, endpoint list |
| `reader` | Item key, title, page, total pages, selected text, attention dwell time |
| `context [--chars N]` | Sliding text window around scroll position (default 2000) |
| `screenshot [--save path] [--crop viewport] [--force]` | Viewport PNG; `--force` skips visual hash cache |
| `outline` | PDF bookmarks / table of contents |
| `pagetext --page N [--detail lines\|words]` | Text with `rect: [x1,y1,x2,y2]` bounding boxes |
| `citations [--page N]` | Citation overlays with coordinates |
| `annotations-map [--page N]` | Annotations with page numbers and PDF coordinates |
| `viewport` | Scroll offsets, scale, client dimensions, visible pages |
| `item KEY` | Full metadata, notes, attachments, related items |
| `graph [--key KEY]` | Related items by tags, collections, reading history |
| `collection [--key K] [--source sidebar\|reader]` | Items in collection; sidebar-first resolution |
| `snapshot [--max-items N]` | Full workspace dump: items, collections, reader state |
| `ingest [--key KEY]` | Full paper extraction: meta, outline, all page text, citations |

## Write

| Command | Description |
|---------|-------------|
| `navigate PAGE` | Jump PDF reader to page |
| `search --query "..." [--no-navigate] [--max-results N]` | Full-text search with bounding boxes; auto-navigates |
| `annotate --text "..." [--comment "..."] [--page N] [--color hex] [--type note\|highlight]` | Add annotation |
| `notify --message "..." [--headline "..."]` | Zotero toast notification |
| `skill-done [--skill name] [--message "..."]` | Signal skill completion; re-enables UI buttons |
| `ingest-write` | Write notes from stdin JSON: `{ parentKey, prefix, tag, deleteExisting, notes[] }` |
| `exec --code "..."` | Execute JavaScript in Zotero runtime |

## Stream

| Command | Description |
|---------|-------------|
| `watch [--wait N]` | Long-poll event stream; default 30s timeout per cycle |

## Environment

| Variable | Default |
|----------|---------|
| `ZOTERO_PAIR_URL` | `http://127.0.0.1:23119/zotero-pair` |
