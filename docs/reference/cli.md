# CLI Commands

`npx zotero-pair <group> <command> [options]` (the short binary name `zp` works too).

Commands are grouped `gh`-style. Run `zotero-pair --help` for the overview, `zotero-pair <group> --help` for a group, and `zotero-pair <group> <command> --help` for flags and examples.

All page numbers are **1-indexed**. Output is natural language by default; pass `--json` for structured JSON, or `--json=field1,field2` (equivalently `--fields field1,field2`) to project specific fields.

::: tip Reads vs. writes
`paper`, `library`, `collection` and `note list` are read-only and never move the user's viewport. Only the `ui` group navigates, and only when the user explicitly asks.
:::

## Core

Connection, status & environment diagnostics.

| Command | Description |
|---|---|
| `ping [--json]` | Check Zotero connection and addon version |
| `status [--json[=fields]]` | Show active paper, page, selected text, and open tabs |
| `tabs [--json]` | List open reader tabs (#index, * = active) |
| `doctor [--json]` | Diagnose Zotero connection, pymupdf4llm, sqlite-vector, and RAG index |

## paper

Explore papers, extract full text, search, and capture pages.

| Command | Description |
|---|---|
| `paper ingest [KEY] [--key K] [--out-dir DIR] [--json[=fields]]` | Overview + ground-truth anchors + full paper markdown in ONE call |
| `paper view [KEY] [--key K] [--json[=fields]]` | Paper metadata, outline, existing notes, and annotations |
| `paper read [KEY] [--key K] [--out FILE] [--json]` | Full paper markdown with `<!-- PAGE N -->` markers (offline first, live fallback) |
| `paper pages [--from N] [--to M] [--key K]` | Read a batch of pages from Zotero reader (max 8 per call) |
| `paper page [PAGE] [--page N] [--detail lines\|words]` | Single page text and optional line/word bounding boxes |
| `paper context [--chars N]` | Text around the user's current viewport (current page + neighbors) |
| `paper screenshot --save PATH [--force] [--max-dim N]` | Capture the active reader viewport as a PNG |
| `paper capture [PAGE] [--page N --save FILE \| --pages 3,5 --dir DIR]` | Offscreen page screenshot without changing the user's viewport |
| `paper outline [--json]` | PDF table of contents / bookmarks |
| `paper search <QUERY> [--query '...'] [--max-results N]` | Silent full-text search inside the active PDF (never navigates) |
| `paper item <KEY> [--json]` | Full item metadata, child notes, attachments, and annotations |
| `paper graph [KEY] [--key K]` | Related items, shared-tag siblings, and reading history |
| `paper citations [--page N] [--json]` | Citation overlays on a page or entire paper |
| `paper annotations [--page N] [--json]` | Annotations with PDF coordinates |
| `paper viewport [--json]` | Scroll offsets, zoom scale, and visible pages |
| `paper pdf-path [KEY] [--key K]` | Local filesystem path to a paper's PDF attachment |
| `paper extract [PDF_PATH] [--key K] [--force]` | Offline PDF → markdown extraction via pymupdf4llm (cached in ~/.zpdb/extracted) |

## note

Read, validate, and create Zotero notes & highlights.

| Command | Description |
|---|---|
| `note list [KEY] [--key K] [--prefix '[ZP-Index]'] [--all]` | Read latest ZP-Index notes for a paper (--all for version history) |
| `note create [KEY] [--catalogue-md F --semantic-md F \| --body-file F \| --tabs id=F,...] [--dry-run] [--index]` | Write notes from Markdown/HTML files with link/LaTeX validation (--dry-run supported) |
| `note complete [KEY] [--catalogue-md F --semantic-md F \| --body-file F \| --tabs id=F,...] [--message '...']` | Workflow: validate + write notes + RAG index + toast + signal done in ONE call |
| `note highlight <TEXT> [--page N] [--comment '...'] [--color '#ffd400']` | Add a highlight or annotation to the active paper |
| `note sync [--status \| --dry-run] [--json]` | Flush queued offline notes (~/.zpdb/pending-writes/) into a running Zotero instance |

## tab

List, add, and remove custom note tabs in ~/.zpdb/config.json.

| Command | Description |
|---|---|
| `tab list [--json]` | List configured note tabs (defaults + custom tabs from config.json) with their toolbar icon or number |
| `tab add <ID> [--label "Label"] [--icon 🧪] [--description "..."] [--no-rag \| --rag]` | Add or update a custom note tab in config.json. `--icon` is one emoji or up to 3 characters (default: the tab's number); anything you do not pass keeps its current value |
| `tab remove <ID>` | Remove a custom tab from config.json (built-in defaults cannot be removed) |

## collection

List collections and inspect collection items.

| Command | Description |
|---|---|
| `collection list [--json[=fields]]` | List all Zotero collections with item counts and indexed status |
| `collection view [KEY] [--key K] [--source sidebar\|reader] [--unindexed]` | List items in a collection (by key, or current sidebar/reader collection) |

## library

Search metadata across your entire Zotero library.

| Command | Description |
|---|---|
| `library search [QUERY] [--query '...'] [--tag T] [--author A] [--limit N]` | Search all Zotero library items by title, author, abstract, or tag (no RAG needed) |
| `library snapshot [--max-items N] [--json]` | Dump full library & active reader state |

## rag

Hybrid vector + BM25 search across indexed papers (notes and full PDF text). Install, models, configuration and maintenance: [RAG Search](/reference/rag).

| Command | Description |
|---|---|
| `rag setup [--model ID] [--no-python] [--force]` | One-command install: sqlite-vector extension, pymupdf4llm in a private Python env, embedding model download, end-to-end self-test. Idempotent; exit code 4 if a required step failed |
| `rag search <QUERY \| --query STR> [--paper KEY] [--tab t1,t2] [--mode hybrid\|vector\|fts] [--limit N]` | Hybrid semantic + BM25 search across indexed papers (filterable by --paper and --tab; `--mode fts` for exact terms) |
| `rag index [KEY] [--key K \| --keys K1,K2,...] [--notes-only]` | Index one paper or a batch: its ZP notes **and** its full PDF text (page-exact). `--notes-only` skips the PDF text |
| `rag index-collection [KEY] [--key K]` | Index all papers in a collection (notes + full text) |
| `rag reindex` | Re-embed everything already indexed (after `rag set-model` or an upgrade) |
| `rag locate <QUERY> [--mode hybrid\|vector\|fts]` | Semantic search + auto-navigate the Zotero reader to the best matching page |
| `rag stats [--by-tab] [--json]` | Index statistics, the active model, and how many chunks await re-embedding (`--by-tab` for a per-source breakdown) |
| `rag prune [--json]` | Remove papers deleted from Zotero from the index (refuses to run while Zotero is unreachable) |
| `rag models [--json]` | List the supported embedding models with languages and download sizes |
| `rag set-model <MODEL_ID>` | Switch the embedding model (then run `rag reindex`) |

## ui

Jump to pages, switch tabs, and show notifications.

| Command | Description |
|---|---|
| `ui jump <PAGE>` | Jump the active reader to a 1-indexed page (ONLY when user asks) |
| `ui tab <INDEX> [--tabId ID]` | Switch to an open reader tab by 0-based index or --tabId |
| `ui search <QUERY> [--max-results N]` | Full-text search in PDF and navigate reader to first match |
| `ui toast <MESSAGE> [--headline TITLE]` | Show a Zotero toast notification |
| `ui done [MESSAGE] [--skill NAME]` | Signal skill completion to Zotero UI |

## Advanced

Event stream and dev bridge execution.

| Command | Description |
|---|---|
| `watch [--wait SECONDS]` | Poll Zotero for skill-trigger events (item context menu) and print them as NDJSON; `--wait` is the polling interval (default 2 s) |
| `exec "return Zotero.version"` | Execute arbitrary JS inside Zotero via Debug Bridge (dev only) |

## Offline mode

When Zotero is not running, metadata commands (`paper view`, `paper item`, `paper pdf-path`, `collection list`, `collection view`, `library search`, `note list`) fall back to a read-only view of `zotero.sqlite`, and `paper read` / `paper extract` work from the local PDF. Note writes are queued in `~/.zpdb/pending-writes/` and flushed into Zotero with `note sync` once it is running again. Commands that need the live reader (`paper pages`, `paper capture`, `ui *`, …) report `not_connected`.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | OK |
| `1` | Runtime error |
| `2` | Usage error (unknown command, missing or invalid argument) |
| `3` | Zotero not connected |
| `4` | Missing dependency (e.g. `pymupdf4llm`, `sqlite-vector`) |
| `5` | Note validation failed (empty note, invalid or out-of-range `zotero://note/jump` page). Raw LaTeX and low link density are warnings only |

With `--json`, errors are returned as `{"error", "message", "suggestion"}`.

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `ZOTERO_BASE_URL` | `http://127.0.0.1:23119` | Zotero server base URL |
| `ZOTERO_BRIDGE_TOKEN` | *(none)* | Debug Bridge token — only needed for `exec` (dev only) |
| `ZOTERO_DATA_DIR` | auto-detected | Zotero data directory used for offline reads |
| `ZP_CONFIG_PATH` | `~/.zpdb/config.json` | Config file for custom note tabs (a project-local `.zotero-pair.json` is also honored) |
