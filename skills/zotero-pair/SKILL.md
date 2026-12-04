---
name: zotero-pair
description: Interactive commands for the user's Zotero PDF reader — explain, search, navigate, annotate.
---

# Zotero Pair · Interactive

**Setup**: `npx zotero-pair ping` — all pages are **1-indexed**. Commands are `zotero-pair <group> <command>` (`zp` is a short alias of the binary). Run `zotero-pair <group> --help` for flags.

## Commands

### Workflow (start here for common tasks)
| Command | Purpose |
|---|---|
| `paper ingest --key K --json` | Metadata + anchors + full content in one call (for note synthesis) |
| `note complete --catalogue-md F --semantic-md F --key K` | Validate + write notes + RAG index + toast + signal done in one call |

### Status (Perception — what is the user looking at?)
| Command | Purpose |
|---|---|
| `status` | Paper title, page, selected text, open tabs with `#index` |
| `tabs` | List reader tabs (`#index`, `*` = current) |
| `paper context --chars 3000` | Current page + 3000 chars neighbors |
| `paper screenshot --save fig.png` | Viewport PNG (use sparingly) |

### Paper (Reading & Research — read-only, never moves the viewport)
| Command | Purpose |
|---|---|
| `paper view` | Paper metadata, outline, page count, existing notes, annotations |
| `paper pages --from 1 --to 8` | Batch page text (max 8 per call) |
| `paper read --key K` | Full paper markdown with `<!-- PAGE N -->` markers (for ingestion) |
| `paper outline` | PDF table of contents |
| `paper search "…"` | Full-text search in PDF (silent, no navigation) |
| `paper page 3` | Single page text (`--detail lines` for boxes) |
| `paper capture --page N --save F` | Offscreen page screenshot (no viewport change) |
| `paper item KEY` | Full metadata + notes + attachments |
| `paper graph` / `paper citations` / `paper annotations` | Related items, citation overlays, annotations with coordinates |
| `collection list` / `collection view` | Collections, and the papers in one (`--unindexed` to filter) |
| `library search "…"` | Search the whole library by title, author, abstract, or tag |

### Note (Persistence — write data, no viewport change)
| Command | Purpose |
|---|---|
| `note list` | Read existing ZP-Index notes for semantic navigation |
| `note create --catalogue-md F --semantic-md F` | Write notes (Markdown or HTML files); `--dry-run` validates only |
| `note highlight "…" --page 4` | Add a highlight / annotation |
| `note sync` | Flush notes queued while Zotero was offline |
| `ui toast "Done"` / `ui done "…"` | Toast in Zotero / signal skill completion |

### UI (User-facing navigation — ONLY when user asks)
| Command | Purpose |
|---|---|
| `ui jump 5` | Jump to page (user asked "take me to page 5") |
| `ui tab 2` | Switch to tab (user asked "open that paper") |
| `ui search "…"` | Search + navigate to first match |

## Workflows

- **"Ingest/note this paper"** → load `../zotero-pair-note/SKILL.md`
- **"Index all papers in this collection"** → load `../zotero-pair-note-collection/SKILL.md`
- **"Search across papers"** → load `../zotero-pair-rag/SKILL.md`

## Dual-Track Rule

**Never change the user's viewport unless they explicitly ask** (e.g. "take me to", "go to", "show me").
- Use `paper search` for silent search — it returns locations without navigating
- Use `paper capture --page N` for offscreen screenshots — never `ui jump` + `paper screenshot`
- Use `ui *` commands ONLY in response to explicit user navigation requests

## Tips

- `paper context` is your workhorse — full page text plus neighboring paragraphs
- `paper search` is always safe — it never touches the viewport
- `paper capture --page N` for any page's screenshot without disturbing the user
- Get `itemKey` from `status` output, use it for `paper item` and `paper graph`
- If `status` shows `selectedText`, treat it as the user's implicit question
- Add `--json` (or `--json=field1,field2`) to any command for structured JSON output
- Exit codes: 0 ok · 1 runtime · 2 usage · 3 Zotero not connected · 4 missing dependency · 5 validation
