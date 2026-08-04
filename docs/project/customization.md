# Customization

Zotero Pair plans to support user configuration via a YAML file. This page describes the design and what will be configurable.

::: info Status
This is a design document. The YAML config system is not yet implemented — the addon currently uses hardcoded defaults. See [Roadmap](/project/roadmap) for timeline.
:::

## Config File

`zotero-pair.config.yml` in the Zotero profile directory or the addon's data directory:

```yaml
# zotero-pair.config.yml

widget:
  enabled: true
  position: top-right        # top-right | top-left | bottom-right | bottom-left

  buttons:
    - id: ingest
      label: Index
      icon: "⚡"
      skill: zotero-pair-note
      tooltip: "Build structured notes for this paper"

    - id: explain
      label: Explain
      icon: "💡"
      skill: explain
      tooltip: "Explain the current page"

    - id: crop
      label: Figure
      icon: "📸"
      skill: crop
      tooltip: "Analyze visible figures"

    # Users can add custom buttons:
    - id: summarize
      label: Summary
      icon: "📋"
      skill: my-custom-summarize
      tooltip: "Generate a one-paragraph summary"

notes:
  prefix: "[ZP-Index]"       # prefix for generated note titles
  tag: Agent-Summary          # tag applied to all generated notes
  catalogue_tag: ZP-Catalogue
  semantic_tag: ZP-SemanticIndex

  # Semantic Index structure template
  semantic_sections:
    - field: "What"
      prompt: "What was done or measured?"
    - field: "How it compares"
      prompt: "How does it compare to prior work or alternatives?"
    - field: "Why it matters"
      prompt: "Why does it matter — what's the causal mechanism?"
    - field: "Takeaway"
      prompt: "One-sentence conclusion."

collection:
  default_source: sidebar     # sidebar | reader
  skip_indexed: true          # skip papers with existing [ZP-Index] notes
  notify_interval: 1          # send progress toast every N papers

events:
  buffer_size: 500
  long_poll_timeout: 50       # seconds per poll cycle
```

## What's Configurable

### Widget Buttons

The `buttons` array defines what appears in the floating toolbar. Each button maps to a skill name emitted in the `ui-trigger-skill` event. Users can:

- **Reorder** buttons by changing array order
- **Remove** built-in buttons by omitting them
- **Add** custom buttons that trigger custom skills
- **Change labels and icons** for built-in buttons

The `skill` value is emitted as `data.skill` in the event. The connected agent's skill dispatch table must handle it.

### Note Format

The `notes` section controls how generated notes are structured:

- `prefix` — title prefix for generated notes (used for duplicate detection)
- Tags for categorization and filtering
- `semantic_sections` — the fields within each Semantic Index section. Default is What/How/Why/Takeaway (Cornell+MIT), but users can customize:

```yaml
# Example: simpler 2-field format
semantic_sections:
  - field: "Summary"
    prompt: "What is the key contribution?"
  - field: "Implications"
    prompt: "What does this mean for the field?"
```

```yaml
# Example: detailed 5-field format
semantic_sections:
  - field: "Objective"
    prompt: "What problem does this address?"
  - field: "Method"
    prompt: "How is it solved?"
  - field: "Results"
    prompt: "What are the quantitative outcomes?"
  - field: "Limitations"
    prompt: "What are the acknowledged limitations?"
  - field: "Takeaway"
    prompt: "One-sentence summary."
```

The prompts are included in the skill file so the agent knows what to generate for each field.

### Collection Behavior

- `default_source` — whether `collection` checks the sidebar or reader paper first
- `skip_indexed` — whether to skip already-indexed papers during batch ingestion
- `notify_interval` — how often to send progress toasts during batch processing

## How Config Gets Loaded

The addon reads the config at startup and merges with defaults. The CLI can also read it to include custom settings in skill file generation. The config is exposed via:

```bash
npx zotero-pair config          # dump current effective config
npx zotero-pair config --key widget.buttons  # specific key
```

## Custom Skills

Beyond configuring buttons, users can write entirely custom skills as `SKILL.md` files. A button's `skill` field maps to whatever skill dispatch the connected agent implements. The skill file describes the protocol; the button triggers it.

Example: a "Literature Review" button that triggers a custom skill generating a comparative table across papers in the collection.
