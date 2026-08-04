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
| `ui-trigger-skill` | Execute `data.skill` — see below |
| `page-change` | Optionally refresh context |
| `text-select` | Offer to explain selected text |
| `reader-open` | New paper — greet or summarize |

### Skill dispatch

These are the `data.skill` values emitted by Zotero's UI buttons:

| `data.skill` | Action |
|---|---|
| `ingest` | Execute `zotero-pair-note` skill (single paper ingestion) |
| `explain` | Run `npx zotero-pair context`, explain current page. Use `data.selectedText` if present. |
| `crop` | Run `npx zotero-pair screenshot --save /tmp/view.png`, analyze visible figures/formulas. |

### After any skill completes

```bash
npx zotero-pair skill-done --skill NAME --message "Done: result"
```

---

## Notes
- Zotero shows green "Agent Ready" dot while a watcher is active
- Empty polls (no events for 50s) are normal — watch retries automatically
- If Zotero restarts, watch reconnects after 2s
- No cleanup needed on agent shutdown — the poll simply stops
