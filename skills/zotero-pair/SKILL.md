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
| `npx zotero-pair screenshot --save fig.png` | Save viewport as PNG |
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
| `npx zotero-pair config` | Get current button configuration |

---

## When to Use Screenshot

Use `screenshot` only when the content **cannot be represented as text**:
- **Figures, diagrams, plots** — raster images embedded in the PDF
- **Complex equations** with special symbols that char extraction mangles
- **Tables with complex layout** where column alignment matters visually
- **Architecture diagrams** or flowcharts

Do NOT screenshot for:
- Regular body text (use `context` or `pagetext`)
- Simple inline equations or references
- Section headings or titles
- Anything you can read from `pagetext`

**Decision rule**: Try `pagetext` first. If the content is a figure/image region (you'll see sparse or no chars in that area), then screenshot.

---

## Workflows

### "Explain what I'm reading"
```bash
npx zotero-pair reader       # get page + selectedText
npx zotero-pair context      # get surrounding text
# Only if the user asks about a figure, diagram, or complex visual:
npx zotero-pair screenshot --save /tmp/view.png
```
Then explain using the text. Only include the screenshot if visual content is involved.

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
Execute the `zotero-pair-note` skill. Creates structured child notes with hyperlinked navigation.

### "Ingest / Note this collection"
Execute the `zotero-pair-note-collection` skill. Batch ingests all papers in the active collection.

---

## Button Customization

The Zotero toolbar buttons are customizable via config. Each button has `id`, `label`, `skill`, `prompt`, and optionally `showWhen` and `children` (dropdown sub-items).

To read current config:
```bash
npx zotero-pair config
```

To set custom buttons (pipe JSON to stdin):
```bash
echo '[
  {"id":"index","label":"Index","skill":"ingest","prompt":"Build structured notes","showWhen":"not-indexed"},
  {"id":"explain","label":"Explain","skill":"explain","prompt":"Explain this page","children":[
    {"id":"page","label":"This Page","skill":"explain","prompt":"Explain the text on this page"},
    {"id":"figure","label":"Figure","skill":"crop","prompt":"Analyze visible figures"},
    {"id":"review","label":"Review","skill":"review","prompt":"List strengths and weaknesses"}
  ]}
]' | npx zotero-pair config --set-buttons
```

**Button fields**:
- `id` — unique identifier
- `label` — display text on button
- `skill` — skill name sent in the `ui-trigger-skill` event
- `prompt` — human description of what the button does (sent in the event)
- `showWhen` — `"always"` (default), `"not-indexed"`, or `"indexed"`
- `children` — array of sub-items (renders as a dropdown menu)

The toolbar has a `?` info badge telling users they can ask their agent to customize buttons.

---

## Tips
- `context` is your workhorse — text centered on current scroll position
- `screenshot` is a last resort for visual content that text cannot represent
- Get `itemKey` from `reader` output — use it for `item` and `graph --key`
- If `reader` shows `selectedText`, treat it as the user's implicit question
- Use `notify` to tell the user what you did after long operations
