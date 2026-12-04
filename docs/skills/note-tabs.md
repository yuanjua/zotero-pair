# Skill: Note Tabs

**Skill file**: `skills/zotero-pair-tabs/SKILL.md`

Lets you shape the note tabs on your papers in plain language. Each paper can carry several child notes, one per **tab**: the built-in **Catalogue** and **Semantic Index**, plus any you add. A tab is a button in the reader toolbar, a tag on its notes, and a filter for [search](/reference/rag).

## Invoking

You never need the command names. Just say what you want:

> Add a tab for my experiments.

> Give the experiments tab a flask icon.

> What tabs do I have?

> Don't include the scratch tab in search.

> Put the ablation results for this paper in the experiments tab.

The agent loads `/zotero-pair-tabs`, picks sensible defaults and tells you what it did.

## What the agent runs

| You say | Command |
|---|---|
| "Add a tab for experiments" | `tab add experiments --label "Experiments" --description "…"` |
| "…with a 🧪 icon" | `tab add experiments --icon 🧪` |
| "Back to plain numbers" | `tab add experiments --icon none` |
| "Keep scratch out of search" | `tab add scratch --no-rag` |
| "Delete the scratch tab" | `tab remove scratch` (notes already written stay in Zotero) |
| "Put this in the experiments tab" | `note create --key K --tab experiments --body-file F` |
| "Search only my experiments notes" | `rag search "…" --tab experiments` |

## What you see in Zotero

The buttons use Zotero's own toolbar style, so they match the native ones in light and dark mode.

| Button | Glyph |
|---|---|
| Catalogue | connected-nodes map |
| Semantic Index | outlined sticky note |
| Your own tab | the icon you chose (an emoji or up to 3 characters), otherwise its **number**: 1 for the first custom tab, 2 for the second, and so on |

A custom tab's button appears on a paper once that paper has a note in the tab. The same settings are described in [Customization](/project/customization#note-tabs) and in the [CLI reference](/reference/cli).
