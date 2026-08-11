---
name: zotero-pair-connect
description: Background listener for Zotero button clicks. Requires background shell support.
---

# Zotero Pair · Background Listener

> Requires background shell or subagent support. If unavailable, use `skills/zotero-pair/SKILL.md` interactively instead.

## Setup

```bash
npx zotero-pair status          # verify connection
npx zotero-pair watch --wait 50 # run in background (don't wait)
npx zotero-pair notify --message "Connected"
```

## Event dispatch

Each output line from `watch` is a `ui-trigger-skill` JSON event:

```json
{"type":"ui-trigger-skill","skill":"skills/zotero-pair-explain/SKILL.md","prompt":"Explain this","page":3}
```

Load the skill file at `data.skill` and follow its instructions.

After any skill completes:
```bash
npx zotero-pair skill-done --skill NAME --message "Done"
```

## Notes
- Green "Agent Ready" dot shows while watcher is active
- Empty polls (no events) are normal — watch retries automatically
- If Zotero restarts, watch reconnects after 2s
