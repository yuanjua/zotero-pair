---
name: zotero-pair
description: Interactive commands for the user's Zotero PDF reader — explain, search, navigate, annotate.
---

# Zotero Pair · Interactive

**Setup**: `npx zotero-pair status` — all pages are **1-indexed**.

## Commands

| Command | Purpose |
|---|---|
| `reader` | Paper title, page, selected text, itemKey |
| `context --chars 3000` | Current page + 3000 chars neighbors |
| `search --query "…"` | Find text, auto-navigates to first match |
| `screenshot --save fig.png` | Viewport PNG (use sparingly) |
| `navigate 5` | Jump to page 5 |
| `outline` | PDF table of contents |
| `pagetext --page 3` | Page text (`--detail lines` for bounding boxes) |
| `item KEY` | Full metadata + notes + attachments |
| `collection` | Items in sidebar-selected collection |
| `annotate --text "…" --page 4` | Add annotation |
| `notify --message "Done"` | Toast in Zotero |

## Workflows

- **"Explain this"** → load `skills/zotero-pair-explain/SKILL.md`
- **"What's this figure?"** → load `skills/zotero-pair-figure/SKILL.md`
- **"Explain this equation"** → load `skills/zotero-pair-formula/SKILL.md`
- **"Ingest/note this paper"** → load `skills/zotero-pair-note/SKILL.md`
- **"Find where X is discussed"** → `search --query "X"`

## Tips

- `context` is your workhorse — full page text plus neighboring paragraphs
- Get `itemKey` from `reader` output, use it for `item` and `graph`
- If `reader` shows `selectedText`, treat it as the user's implicit question
- Add `--json` to any command for raw JSON output
