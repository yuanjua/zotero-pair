# Troubleshooting

## Connection refused / fetch failed

**Cause**: Zotero isn't running, or the addon isn't loaded.

1. Make sure **Zotero is running**
2. Check the addon: **Tools → Plugins** — "Zotero Pair" should show as enabled
3. Try in your browser: `http://127.0.0.1:23119/zotero-pair/status`
   - If you see JSON with `"connected": true` → addon is working
   - If you see "No endpoint found" → addon isn't loaded, restart Zotero
4. If the addon shows as disabled, enable it and restart Zotero. Zotero does this to add-ons it did not install itself unless the profile exempts them, which is the one line (`extensions.autoDisableScopes`) the installer adds to `user.js`. Re-run the installer, or enable it here once
5. Zotero running, addon enabled, and still nothing at that URL? See [Zotero's local server](#zotero-s-local-server-is-off-or-its-port-is-taken) below

## Zotero's local server is off or its port is taken

The addon's endpoints live on Zotero's built-in local server. Zotero starts it only when the preference `extensions.zotero.httpServer.enabled` is `true`, which is the default, so most people never touch it. There is no switch for it in Settings, so it is off only if someone turned it off.

1. **Settings → Advanced → Config Editor**, search for `httpServer`
2. `extensions.zotero.httpServer.enabled` must be `true`; `extensions.zotero.httpServer.port` is `23119` unless you changed it
3. Restart Zotero
4. If another program (a second Zotero, for example) already uses the port, Zotero's server cannot start. Quit the other program, or give Zotero a free port and point the CLI at it: `ZOTERO_BASE_URL=http://127.0.0.1:<port> npx zotero-pair ping`

Zotero's separate "local API" setting (Settings → Advanced) is not needed.

## No active reader

**Cause**: No PDF is open in Zotero.

**Fix**: Double-click any PDF attachment in Zotero's library view to open it in a reader tab.

## `Page not loaded`

**Cause**: The PDF page hasn't been rendered yet by Zotero's viewer.

**Fix**: Navigate to that page first, then retry:
```bash
npx zotero-pair ui jump 5
npx zotero-pair paper page --page 5
```

## Wrong collection returned

**Cause**: `collection view` reads the sidebar selection by default.

**Fix**: Pass the key explicitly (`npx zotero-pair collection view COLLECTION_KEY`; list keys with `collection list`), or click the desired collection in Zotero's left panel and re-run.

## Hyperlinks don't navigate

`zotero://note/jump` links only work inside Zotero's own note editor. They won't work in external browsers or apps.

## RAG search returns no results

1. **Check the index**: `npx zotero-pair rag stats` — 0 papers means nothing is indexed yet.
2. **Index it**: `npx zotero-pair rag index` (notes + full PDF text; `--notes-only` for just the notes).
3. **Exact words not found?** Try `--mode fts`; for ideas use the default `hybrid`.
4. **Check everything at once**: `npx zotero-pair doctor`.

## RAG setup problems

`npx zotero-pair rag setup` is safe to re-run. The most common failures:

| Symptom | Fix |
|---|---|
| `sqlite-vector not found` | `npx zotero-pair rag setup`. (It is [sqliteai/sqlite-vector](https://github.com/sqliteai/sqlite-vector), *not* `sqlite-vec` — a `vec0.*` file will not work.) |
| Download from GitHub fails | Set `ZP_VECTOR_URL` to a mirror, or follow [manual install](/reference/rag#manual-install). `curl` honours `HTTPS_PROXY` |
| Model download fails or is slow | `HF_ENDPOINT=https://hf-mirror.com npx zotero-pair rag setup` (Node's downloader ignores proxy variables) |
| "could not create venv" (Debian/Ubuntu) | `sudo apt install python3-venv`, then re-run |
| "Python 3.11+ not found (saw python3 = 3.9.6)" | The system Python is too old (macOS ships 3.9). Install a newer one — `brew install python`, python.org, or `sudo apt install python3` — then re-run `rag setup` |
| `pip finished but "import pymupdf4llm" fails` | The only Python found is too new for some dependency's wheels (for example a just-released 3.15). Install Python 3.12 or 3.13 next to it and re-run `rag setup`; it prefers those versions automatically |
| `paper read` warns "Only N/M pages were readable" | No `pymupdf4llm` found → `npx zotero-pair rag setup` |
| "N chunks embedded with a different model" | `npx zotero-pair rag reindex` |
| `RAG database … outdated schema` | The index is a cache: delete `~/.zpdb/rag.db`, then `npx zotero-pair rag index-collection` |

More in the [RAG reference](/reference/rag#troubleshooting).

## macOS: "cannot be opened because the developer cannot be verified"

Gatekeeper blocks the sqlite-vector library (`rag setup` removes the quarantine flag for you; by hand):
```bash
xattr -d com.apple.quarantine ~/.zpdb/vector.dylib
```

## Notes missing after write

1. Check the response for errors
2. Verify `parentKey` matches the paper (from `npx zotero-pair status`)
3. Expand the parent item in Zotero's library to see child notes
4. Check all versions: `npx zotero-pair note list --all`

## Toolbar not visible

The toolbar only appears on PDF reader tabs. Switch to a tab with a PDF open.

## Windows: `better-sqlite3` build fails

```powershell
npm install -g windows-build-tools
```

Or install with prebuilt binaries:
```powershell
npm install better-sqlite3 --build-from-source=false
```
