# Skill Files

Self-contained markdown instruction sets consumed by AI agents. Each file specifies when to use it, the CLI commands to run, the execution protocol, and constraints.

## Available Skills

| File | Purpose | Typical request |
|------|---------|-----------------|
| `skills/zotero-pair/SKILL.md` | Interactive reading assistant; hands off ingestion and cross-paper questions | "what am I reading", "explain this" |
| `skills/zotero-pair-explain/SKILL.md` | Explain the current page or selection, grounded in the whole paper | "explain this paragraph" |
| `skills/zotero-pair-figure/SKILL.md` | Analyze a figure, chart or diagram | "what does Figure 2 show" |
| `skills/zotero-pair-formula/SKILL.md` | Decode an equation, trace its symbols | "walk me through equation 3" |
| `skills/zotero-pair-find/SKILL.md` | Locate and navigate to a section, figure or concept | "where is the ablation" |
| `skills/zotero-pair-note/SKILL.md` | Single paper → Catalogue + Semantic Index notes | "index this paper" |
| `skills/zotero-pair-note-collection/SKILL.md` | Batch-ingest a collection plus a cross-paper matrix | "index this collection" |
| `skills/zotero-pair-rag/SKILL.md` | Search across all indexed papers with citations | "which papers use contrastive pretraining" |
| `skills/zotero-pair-tabs/SKILL.md` | Create, re-icon, rename, hide from search or remove note tabs; write notes into them | "add a tab for experiments", "give it a flask icon" |
| `skills/setup-rag/SKILL.md` | One-time semantic-search setup and model choice | "set up semantic search" |
| `skills/zotero-pair-connect/SKILL.md` | Background listener for context-menu triggers | "connect to zotero", "watch for events" |

The [installer](/guide/install) installs all of them for your agents with `npx skills add yuanjua/zotero-pair`.

## Skill Structure

```yaml
---
name: skill-name
description: One line saying what it does and when an agent should reach for it
---
# Skill Title
## Protocol
### Step 1 — ...
### Step 2 — ...
## Constraints
```

The `description` is what an agent matches your request against, so it should state both the capability and the situations that call for it. The body contains the complete instructions: CLI commands with expected inputs and outputs, a step-by-step protocol, formatting rules, and how to signal completion (`zp ui done`).

## Composition

Skills reference each other by relative path: `zotero-pair-note-collection` runs `zotero-pair-note` per paper, and the interactive `zotero-pair` skill hands off to `zotero-pair-note` and `zotero-pair-note-collection` for ingestion requests and to `zotero-pair-rag` for questions that span papers.

## Custom Skills

Create `skills/your-skill/SKILL.md` that drives `npx zotero-pair` commands. Use `--json` for machine-readable output and check the [exit codes](/reference/cli) to recover from failures. Your skill can also target [custom note tabs](/project/customization).
