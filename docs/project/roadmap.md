# Roadmap

## Shipped in 0.1.0

| Feature | Where to read about it |
|---------|------------------------|
| **Semantic + keyword search** over your own notes *and* the full text of every paper (page by page, so answers cite an exact page), fully local | [RAG Search](/reference/rag) |
| **`zotero-pair-rag` and `setup-rag` skills** for cross-paper questions and one-command setup | [Skill Files](/reference/skills) |
| **Custom note tabs** with their own tag, title, toolbar button and search scope, configured in `config.json` | [Customization](/project/customization) |
| **Offline mode** — read from your library and queue writes while Zotero is closed, flushed with `note sync` | [CLI Commands](/reference/cli) |
| **One-command installers** for macOS/Linux and Windows | [Installation](/guide/install) |
| **End-to-end harness** that boots a real Zotero with the addon (`npm run e2e`), plus a CI matrix for Linux, macOS and Windows | [Development](/guide/development) |

## Planned

### Near-Term

| Feature | Description |
|---------|-------------|
| **npm publish** | `npm install -g zotero-pair` for global CLI access without `npx`. The release workflow publishes on a version tag once an `NPM_TOKEN` secret is configured |
| **Annotation feed** | The addon already records annotation changes at [`/events`](/reference/api#event-types); a CLI stream for agents to follow new highlights and notes is still to come |
| **Formula OCR** | Reconstruct LaTeX from CM-font character positions (currently possible from char data but not automated) |
| **Configurable toolbar** | Choose and order the reader toolbar buttons and the skill each one triggers. See [Customization](/project/customization#not-yet-configurable) |

### Mid-Term

| Feature | Description |
|---------|-------------|
| **Cross-reference graph** | Shared citation analysis across a collection — "papers X, Y, Z all cite [14]". Today `paper graph` covers tag and collection overlap |
| **Reading session export** | Export an annotated reading session (pages visited, time spent, highlights, agent explanations) as a report |
| **Note section templates** | User-defined structure for the Semantic Index. Tab names, tags and titles are already configurable |

### Longer-Term

| Feature | Description |
|---------|-------------|
| **Zotero Sync compatibility** | Ensure generated notes sync cleanly across devices via Zotero Sync |
| **Multi-library support** | Handle group libraries, not just the user's personal library |
| **PDF annotation injection** | Write agent annotations back as native PDF annotations (not just Zotero annotations) |
