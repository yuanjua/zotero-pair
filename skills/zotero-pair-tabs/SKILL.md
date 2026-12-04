---
name: zotero-pair-tabs
description: Create, rename, re-icon, hide from search, or remove the note tabs on the user's papers, and write notes into them. Use when the user says things like "add a tab for experiments", "I want a separate place for my critique / code notes / questions", "give it a flask icon", "stop searching the scratch tab", "what tabs do I have", "put this in the experiments tab".
---

# Zotero Pair · Note Tabs

Every paper can carry several child notes, grouped into **tabs**. Two are built in: `catalogue` (map of the paper) and `semantic_index` (Cornell synthesis). The user can add more for anything they want to keep apart: experiments, critique, code notes, open questions, a scratchpad.

A tab is three things at once: a **button in the Zotero reader toolbar**, a **tag** on its notes, and a **filter** for search (`rag search --tab`). You manage all of it with `tab` commands. Never edit `config.json` by hand.

## Do it, don't interview

Users talk naturally and will not know any flag names. Pick sensible values, run the command, and say what you did in one or two sentences. Ask a question only when the request is truly ambiguous (for example "delete the tab" when several exist).

## What the user says → what you run

| The user says | Run |
|---|---|
| "What tabs do I have?" | `npx zotero-pair tab list` |
| "Add a tab for experiments" / "I want a place for my critique" | `npx zotero-pair tab add experiments --label "Experiments" --description "Ablation tables, hyperparameters and metrics"` |
| "…and give it a flask icon" / "use 🧪" | add `--icon 🧪` to the command above (choose a fitting emoji when they name a thing, not an emoji) |
| "Change the experiments icon to 🔬" | `npx zotero-pair tab add experiments --icon 🔬` (changes only the icon) |
| "Go back to plain numbers" / "remove the icon" | `npx zotero-pair tab add experiments --icon none` |
| "Rename it to Ablations" | `npx zotero-pair tab add experiments --label "Ablations"` |
| "Keep the scratch tab out of search" | `npx zotero-pair tab add scratch --no-rag` |
| "Make it searchable again" | `npx zotero-pair tab add scratch --rag` |
| "Delete the scratch tab" | `npx zotero-pair tab remove scratch`, then tell them the notes already written stay in Zotero |
| "Write the experiments for this paper" / "put this in the critique tab" | see **Writing into a tab** below |
| "Search only my experiments notes" | `npx zotero-pair rag search "…" --tab experiments` (see `../zotero-pair-rag/SKILL.md`) |

`tab add` on an existing id **updates** it and changes only what you pass, so re-running is always safe.

## Defaults to use

- **id**: a lowercase slug from the user's words ("Bio protocols" → `bio_protocols`). The CLI normalizes it for you.
- **label**: the user's own wording, in Title Case.
- **description**: always write one, in a sentence. It is what future agents read to decide what belongs in the tab.
- **icon**: none unless the user asks for one or gives an emoji. Without an icon the toolbar button shows the tab's **number** (1 for the first custom tab, 2 for the second, in `config.json` order). Never ask the user about icons. An icon is one emoji or up to 3 characters.
- **rag**: on, unless the user calls the tab scratch, private or temporary.
- The built-in tabs cannot be added, removed or re-iconed: Catalogue and Semantic Index have fixed icons.

## What the user sees

After `tab add` the output ends with `Toolbar updated in Zotero.` (the open paper's toolbar changes at once) or says Zotero is not running (the button appears when they next open a paper). A custom tab's button shows on a paper only once that paper has a note in the tab, so after creating a tab tell the user: "it will show up on a paper as soon as it has a note in it". The buttons are styled like Zotero's own toolbar buttons.

## Writing into a tab

Read the paper first with `npx zotero-pair paper ingest --key KEY --json` (see `../zotero-pair-note/SKILL.md`, Step 1, for how to use its `anchors` for page links). Then write Markdown or HTML into a file and run one of:

```bash
# One note in one tab (title comes from the tab)
npx zotero-pair note create --key KEY --tab experiments --body-file /tmp/exp.md

# Several tabs in one call; the built-in ids work too
npx zotero-pair note create --key KEY --tabs catalogue=/tmp/c.md,semantic_index=/tmp/s.md,experiments=/tmp/e.md

# Write + index for search + toast + signal done, in one call
npx zotero-pair note complete --key KEY --tabs experiments=/tmp/exp.md --message "Added experiments notes"
```

Follow the tab's `description` (from `tab list --json`) for what belongs in the note. The same link rules as `zotero-pair-note` apply: `zotero://note/jump?page=N` links, no LaTeX. Notes in a tab with `rag=on` are indexed by `note complete` and by `note create --index`.

## Rules

- Create only the tabs the user asked for. Remove a tab only when they ask.
- Exit code 2 from `tab add` means a bad id or an icon longer than 3 characters. Fix it and retry without bothering the user.
- If Zotero is closed, notes are queued and `tab add` still works; run `npx zotero-pair note sync` once Zotero is open.
