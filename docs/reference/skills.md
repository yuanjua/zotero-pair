# Skill Files

Self-contained markdown instruction sets consumed by AI agents. Each file specifies trigger phrases, CLI commands, execution protocol, and constraints.

## Available Skills

| File | Purpose | Trigger |
|------|---------|---------|
| `skills/zotero-pair/SKILL.md` | Interactive reading assistance | "explain this", "search for", "what am I reading" |
| `skills/zotero-pair-note/SKILL.md` | Single paper → Catalogue + Semantic Index | "ingest this paper", "index this paper" |
| `skills/zotero-pair-note-collection/SKILL.md` | Batch collection ingestion | "ingest this collection", "index collection" |
| `skills/zotero-pair-connect/SKILL.md` | Persistent event listener | "connect to zotero", "watch for events" |

The root `SKILL.md` serves as a discovery index.

## Skill Structure

```yaml
---
name: skill-name
description: One-line description
metadata:
  version: "0.8.0"
  prefix: "[ZP-Index]"
---
# Skill Title
## Protocol
### Step 1 — ...
### Step 2 — ...
## Constraints
```

Each skill contains complete instructions — trigger phrases, CLI commands with expected inputs/outputs, step-by-step protocol, formatting rules, and completion signaling.

## Composition

Skills reference each other: `zotero-pair-note-collection` calls `zotero-pair-note` per item. The `zotero-pair` interactive skill links to `zotero-pair-note` for ingestion requests.

## Custom Skills

Create `skills/your-skill/SKILL.md` using `npx zotero-pair` commands. The `exec --code` command provides escape-hatch access to Zotero's full JS runtime for operations not covered by standard endpoints.
