# Skill: Background Pairing

**Skill file**: `skills/zotero-pair-connect/SKILL.md`

Persistent agent connection. The agent runs `zp watch` in the background and reacts when you trigger it from Zotero — without typing a chat command.

## Invoking

> Use `/zotero-pair-connect` to pair with my Zotero in the background.

The agent starts a background `watch` process and listens for triggers.

## Triggering a skill from Zotero

Once paired, right-click one or more papers in your library and choose **Zotero Pair: Build RAG Index**. Zotero shows an "Agent Dispatched" toast, and `watch` prints a line like:

```json
{"type":"ui-trigger-skill","timestamp":"2026-01-01T12:00:00.000Z",
 "skill":"skills/zotero-pair-note/SKILL.md","itemKeys":["ABCD1234"],"triggeredFrom":"context-menu"}
```

The agent loads the skill named in `skill` — [Paper Notes](/skills/paper-notes) — and runs it for every key in `itemKeys`, then signals completion with `zp ui done`.

This is the hands-free mode: select papers in Zotero, click once, and the agent builds the notes and the search index.

::: info Polling, not push
`zp watch` polls the addon every 2 seconds (`--wait N` changes the interval). A trigger therefore reaches the agent within about that long. The addon keeps recent events in a buffer, so nothing is lost between polls.
:::

## Other events

The addon records more than triggers — page changes, text selection, tab switches, annotations, opened papers. `watch` only forwards triggers, but your own tooling can read all of them from the [`/events`](/reference/api#event-types) endpoint.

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

- Polls that return nothing are normal — `watch` just keeps going
- If Zotero restarts, `watch` reconnects on the next poll
- Stopping the agent stops the process; nothing is left running in Zotero
