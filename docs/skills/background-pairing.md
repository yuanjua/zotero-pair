# Skill: Background Pairing

**Skill file**: `skills/zotero-pair-connect/SKILL.md`

Persistent agent connection. The agent holds a long-poll in the background and reacts to what you do in Zotero — page changes, text selection, and widget button clicks — without explicit chat commands.

## Invoking

> Use `/zotero-pair-connect` to pair with my Zotero in the background.

The agent starts a background `watch` process and listens for events.

## The Widget Interaction Loop

Once paired, the Zotero toolbar widget becomes interactive:

```
┌────────────────────────────────────────────────────┐
│  ● Agent Ready  │  Index  │  Explain  │  Figure    │
└────────────────────────────────────────────────────┘
```

| Button | What happens |
|--------|-------------|
| **Index** | Agent receives `ui-trigger-skill` event with `skill: "ingest"` → executes [Paper Notes](/skills/paper-notes) skill |
| **Explain** | Agent receives event with `skill: "explain"` → reads `context`, explains current page; uses `selectedText` if present |
| **Figure** | Agent receives event with `skill: "crop"` → captures screenshot, analyzes visible figures/formulas |

The green dot shows "Agent Ready" when connected. Buttons show a loading spinner during skill execution and return to idle when the agent signals `skill-done`.

**This is the hands-free mode.** You read a paper, click "Explain" when something is confusing, click "Index" when you want structured notes. The agent responds without you typing in the chat.

## Automatic Reactions

Beyond button clicks, the agent receives events for:

| Event | When | Possible agent action |
|-------|------|----------------------|
| `page-change` | You navigate to a different page | Refresh context, preload page analysis |
| `text-select` | You highlight text in the PDF | Offer to explain the selection |
| `reader-open` | You open a new paper | Greet, summarize, or check if indexed |

The skill file defines dispatch rules — agents follow them to decide which events warrant a response.

## Requirements

Your agent must support **background shell commands** or **subagents**:

| Agent | Mechanism | Works? |
|-------|-----------|--------|
| Cursor | Subagents, background shell | Yes |
| agy | Background tasks with output wakeup | Yes |
| Claude Code | Background processes | Yes |
| Codex | CLI sandbox, no background | No — use [Reading Assistant](/skills/reading-assistant) instead |

If the agent doesn't support background tasks, the skill file instructs it to tell you: *"I can help interactively — just ask me questions about what you're reading."* and falls back to the interactive skill.

## Resilience

- Empty polls (no events in 50s) are normal — auto-retries
- Zotero restart → agent reconnects after 2s backoff
- Agent shutdown → poll stops cleanly, widget reverts to "No Agent"
- Multiple watchers supported (unusual but safe)
