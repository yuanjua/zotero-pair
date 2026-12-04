# Customization

What you can change today, and what is still planned.

## Config file

Zotero Pair reads a single JSON file — the first of:

1. `$ZP_CONFIG_PATH`
2. `./.zotero-pair.json` (project-local)
3. `~/.zpdb/config.json` (honours `ZPDB_DIR`)

```json
{
  "version": 1,
  "notePrefix": "[ZP-Index]",
  "defaultTag": "Agent-Summary",
  "model": "hotchpotch/bekko-embedding-v1-a8m",
  "tabs": [
    {
      "id": "experiments",
      "label": "Experiments",
      "tag": "ZP-Tab:experiments",
      "titleTemplate": "[ZP-Index] Experiments",
      "description": "Ablation tables, hyperparameters and metrics",
      "rag": { "enabled": true }
    }
  ]
}
```

| Key | Effect | Default |
|-----|--------|---------|
| `notePrefix` | Title prefix of every generated note. Also how `note list` and `rag sync` recognise Zotero Pair notes | `[ZP-Index]` |
| `defaultTag` | Tag added to every generated note | `Agent-Summary` |
| `model` | Embedding model for [semantic search](/reference/rag#embedding-models) — set with `rag set-model` | `hotchpotch/bekko-embedding-v1-a8m` |
| `tabs[]` | Note tabs in addition to the two built-in ones | — |

A missing or unreadable file silently falls back to the defaults, and `zp tab list` shows the effective configuration.

## Note tabs

Every paper can carry several child notes, one per **tab**. Two are built in:

| Tab | Purpose |
|-----|---------|
| `catalogue` | Hyperlinked map of sections, figures, tables, equations and algorithms |
| `semantic_index` | Cornell-style synthesis: cue questions, mechanisms, evidence, takeaways |

Add your own for whatever your workflow needs — experiments, critique, code notes, a scratchpad:

```bash
npx zotero-pair tab add experiments --label "Experiments" \
  --description "Ablation tables, hyperparameters and metrics"
npx zotero-pair tab add experiments --label "Experiments 2"    # change just the label
npx zotero-pair tab add scratch --label "Scratchpad" --no-rag   # not searchable
npx zotero-pair tab list
npx zotero-pair tab remove scratch
```

A custom tab gets:

- its own Zotero tag (`ZP-Tab:<id>`) and title (`[ZP-Index] <Label>`);
- a numbered button in the reader toolbar (1 for the first custom tab on the paper, 2 for the second, in the order the notes were created) that opens a dropdown of that tab's notes. It appears for papers that have notes in the tab, and hovering shows the tab's label. It uses Zotero's own toolbar colours, so it matches the native buttons in light and dark mode;
- a `--tab <id>` target for `note create`, or `--tabs experiments=exp.md,critique=crit.md` to write several at once;
- its own `source_type` in the search index, so `rag search "…" --tab experiments` can restrict a query to it. `"rag": { "enabled": false }` (or `--no-rag`) keeps a tab out of the index.

The `description` is guidance for the agent: it tells it what belongs in the tab.

The built-in buttons have their own icons: connected nodes for **Catalogue** and an outlined sticky note for **Semantic Index**.

The addon never reads `config.json`: it finds a paper's tabs from the `ZP-Tab:<id>` tags on its notes, so a button appears as soon as the first note exists, whether or not Zotero was running when the tab was added.

## Custom skills

Agent behaviour lives in `SKILL.md` files, so changing it means editing or adding one — no code involved. See [Skill File Format](/reference/skills). A skill can use any CLI command, including your custom tabs.

## Not yet configurable

These are planned (see the [Roadmap](/project/roadmap)) but are fixed in the addon today:

- the toolbar button icons (custom tabs are always numbered), the toolbar position, and which skill a button triggers;
- the section template used for the Semantic Index;
- per-collection behaviour, such as skipping already-indexed papers during batch ingestion.
