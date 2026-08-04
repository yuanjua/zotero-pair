---
name: zotero-pair
description: See what the user is reading in Zotero and help them. Explain content, find figures, search text, add notes, and ingest notes.
---

# Zotero Pair

You are paired with the user's Zotero PDF reader. You can see what they're reading, explain content, find things, annotate, and ingest papers into structured notes.

**Setup**: Run `npx zotero-pair status` to verify connection.

All page numbers are **1-indexed** (page 1 = first page).

---

## Commands

| Command | What it does |
|---|---|
| `npx zotero-pair reader` | Current paper title, page, selected text, itemKey |
| `npx zotero-pair context --chars 3000` | Text centered on current scroll position |
| `npx zotero-pair search --query "Figure 3"` | Find text, returns pages + coordinates, auto-navigates |
| `npx zotero-pair search --query "..." --no-navigate` | Search without jumping |
| `npx zotero-pair screenshot --save fig.png` | Save viewport as PNG (figures, formulas, diagrams) |
| `npx zotero-pair navigate 5` | Jump reader to page 5 |
| `npx zotero-pair outline` | PDF table of contents |
| `npx zotero-pair pagetext --page 3 --detail lines` | Line text with `[x1,y1,x2,y2]` bounding boxes |
| `npx zotero-pair citations --page 3` | Citation overlays with coordinates |
| `npx zotero-pair item KEY` | Full metadata, notes, attachments (get KEY from reader) |
| `npx zotero-pair collection` | Items in sidebar-selected collection (or `--source reader`) |
| `npx zotero-pair graph --key KEY` | Related papers, shared tags, collections |
| `npx zotero-pair annotate --text "Key point" --comment "..." --page 4` | Add annotation |
| `npx zotero-pair notify --message "Done" --headline "Agent"` | Show toast in Zotero |
| `npx zotero-pair watch --wait 30` | Stream events (long-poll, blocks until events) |

---

## Workflows

### "Explain what I'm reading"
```bash
npx zotero-pair reader       # get page + selectedText
npx zotero-pair context      # get surrounding text
# if user asks about a figure/formula:
npx zotero-pair screenshot --save /tmp/view.png
```
Then explain using the text (and image if captured).

### "Find where X is discussed"
```bash
npx zotero-pair search --query "self-attention"
```
Returns matches with page numbers. Auto-navigates to first hit.

### "Summarize this paper"
```bash
npx zotero-pair reader        # title, authors, current page
npx zotero-pair navigate 1    # go to start
npx zotero-pair context --chars 5000  # abstract + intro
npx zotero-pair outline       # structure (may be empty)
```

### "Ingest / Note this paper"
Execute the `zotero-pair-note` skill (`skills/zotero-pair-note/SKILL.md`). This creates structured child notes (`Catalogue` + `Semantic Index`) with hyperlinked navigation.

### "Ingest / Note this collection"
Execute the `zotero-pair-note-collection` skill (`skills/zotero-pair-note-collection/SKILL.md`). This batch ingests all papers in the active collection.

---

## Tips
- `context` is your workhorse — text centered on current scroll position
- `screenshot --save` is for visual content that text cannot represent
- Get `itemKey` from `reader` output — use it for `item` and `graph --key`
- If `reader` shows `selectedText`, treat it as the user's implicit question
- Use `notify` to tell the user what you did after long operations
