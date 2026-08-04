---
name: zotero-pair
description: Bring your own agent to Zotero — see what the user is reading, explain content, find figures, search text, and build structured knowledge notes. No API keys, no external apps.
---

# Zotero Pair

Pair any AI agent with the user's Zotero PDF reader via CLI commands.

```bash
npx zotero-pair status   # verify connection
```

All page numbers are **1-indexed**. Run `npx zotero-pair --help` for full command list.

---

## Skills

| Skill | When to use |
|---|---|
| `skills/zotero-pair/SKILL.md` | Interactive commands — explain, search, navigate, annotate |
| `skills/zotero-pair-note/SKILL.md` | Single paper ingestion — Catalogue + Semantic Index notes |
| `skills/zotero-pair-note-collection/SKILL.md` | Collection batch ingestion — all papers in active collection |
| `skills/zotero-pair-connect/SKILL.md` | Optional: persistent background event listener |

---

## Quick Reference

### Read
```bash
npx zotero-pair reader                        # current paper, page, selected text
npx zotero-pair context --chars 3000          # text around current position
npx zotero-pair screenshot --save fig.png     # viewport image
npx zotero-pair search --query "Figure 3"     # find text + auto-navigate
npx zotero-pair outline                       # PDF table of contents
npx zotero-pair pagetext --page 3 --detail lines  # line text with bounding boxes
npx zotero-pair item KEY                      # metadata (KEY from reader)
npx zotero-pair collection                    # papers in sidebar-selected collection
npx zotero-pair collection --source reader    # papers in current paper's collection
npx zotero-pair graph --key KEY               # related papers
```

### Write & Ingest
```bash
npx zotero-pair navigate 5                    # jump to page 5
npx zotero-pair annotate --text "..." --page 4  # add annotation
npx zotero-pair ingest                        # extract paper data for note ingestion
echo '{...}' | npx zotero-pair ingest-write    # write back generated notes
npx zotero-pair notify --message "Done"       # toast notification
npx zotero-pair skill-done --skill NAME       # signal skill completion
```

### Stream
```bash
npx zotero-pair watch --wait 30               # long-poll event stream
```
