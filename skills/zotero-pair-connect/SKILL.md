---
name: zotero-pair-connect
description: "OPTIONAL: Persistent background connection to Zotero's event stream. Requires background task support. If unsupported, use zotero-pair skill instead for interactive access."
---

# Zotero Pair · Background Connection (Optional)

> **REQUIREMENT**: Your agent must support **background shell commands** or **subagents**. If not, tell the user: *"I can help interactively — just ask me questions about what you're reading."* Use the `zotero-pair` skill instead.

## What this does

Holds a long-poll so you react automatically when the user presses buttons in Zotero or changes pages.

---

## Setup

### 1. Verify

```bash
npx zotero-pair status
```

### 2. Start listener

Run as a **background/async** command (do NOT wait for completion):

```bash
npx zotero-pair watch --wait 50
```

This streams events as JSON lines. Each line is one event. The command blocks up to 50 seconds per poll cycle, retrying automatically on connection loss.

### 3. Announce

```bash
npx zotero-pair notify --message "Connected and listening"
```

---

## Event dispatch

Events arrive as JSON lines: `{"type":"...","timestamp":"...",...}`

| Event | Action |
|---|---|
| `ui-trigger-skill` | Execute based on `data.skill` and `data.prompt` — see below |
| `page-change` | Optionally refresh context |
| `text-select` | Offer to explain selected text |
| `reader-open` | New paper — greet or summarize |

### Skill dispatch

The `ui-trigger-skill` event contains `data.skill` and `data.prompt`. Use both to decide what to do.

| `data.skill` | Default action |
|---|---|
| `ingest` | Execute `zotero-pair-note` skill (single paper ingestion) |
| `explain` | Run `npx zotero-pair context`, explain current page using text. Only use `screenshot` if the content references a figure/diagram you can't read as text. |
| `crop` | Run `npx zotero-pair pagetext` first. If the area is a figure (sparse chars), then `npx zotero-pair screenshot --save /tmp/view.png` and analyze. Otherwise explain from text. |
| `formula` | Run `npx zotero-pair pagetext --page N --detail lines`, find the equation region, explain it. Screenshot only if char extraction is garbled. |
| other | Custom skill from user config. Read `data.prompt` to understand intent. |

### Screenshot decision rule

Do NOT default to screenshotting. Use this process:
1. Run `npx zotero-pair context` or `npx zotero-pair pagetext --page N`
2. If the content is text-representable, use text only
3. If the user asks about a **figure, diagram, plot, or complex visual**, then screenshot
4. If `pagetext` shows a region with very few chars (image area), then screenshot

### After any skill completes

```bash
npx zotero-pair skill-done --skill NAME --message "Done: result"
```

---

## Customizing buttons

When a user clicks the `?` badge in the toolbar, they'll learn they can ask you to customize buttons. Use the config API:

```bash
echo '[...buttons JSON...]' | npx zotero-pair config --set-buttons
```

See `zotero-pair` skill for the button config schema.

---

## Notes
- Zotero shows green "Agent Ready" dot while a watcher is active
- Empty polls (no events for 50s) are normal — watch retries automatically
- If Zotero restarts, watch reconnects after 2s
- No cleanup needed on agent shutdown — the poll simply stops
