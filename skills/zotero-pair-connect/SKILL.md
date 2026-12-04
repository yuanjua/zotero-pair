---
name: zotero-pair-connect
description: Background listener for Zotero context-menu triggers ("Zotero Pair: Build RAG Index"). Requires background shell support.
---

# Zotero Pair · Background Listener

> Requires background shell or subagent support. If unavailable, use `../zotero-pair/SKILL.md` interactively instead.

## Setup

```bash
npx zotero-pair ping                     # verify connection
npx zotero-pair watch                    # run in background (don't wait); polls every 2 s
npx zotero-pair ui toast "Connected"
```

`--wait N` is the **polling interval in seconds** (default 2), not a server-side hold — keep it small, or a trigger takes up to N seconds to be noticed.

## Event dispatch

`watch` prints one JSON line per trigger. Today the only trigger is the item context-menu entry **Zotero Pair: Build RAG Index** (right-click one or more papers in the library):

```json
{"type":"ui-trigger-skill","timestamp":"2026-01-01T12:00:00.000Z","skill":"skills/zotero-pair-note/SKILL.md","itemKeys":["ABCD1234"],"triggeredFrom":"context-menu"}
```

Load the skill file named in `skill` (relative to the repo root) and run it for every key in `itemKeys`.

After any skill completes:
```bash
npx zotero-pair ui done "Done" --skill NAME
```

## Notes
- No output between triggers is normal — `watch` keeps polling by itself
- If Zotero restarts, `watch` reconnects on the next poll
