# Development Guide

::: info This page is for contributors
If you're a user, see [Installation](/guide/install) instead. You don't need any of this to use Zotero Pair.
:::

## Prerequisites

- **Node.js** ≥ 18
- **Zotero 7+** (betas included)
- **Debug Bridge add-on** — *optional but strongly recommended for development*. It lets you reload your build into a running Zotero and inspect live state without restarting. Setup takes two minutes: see [Debug Bridge](#debug-bridge).

## Project Structure

```
zotero-pair/
├── src/
│   ├── sdk/                    # Core Zotero communication layer
│   │   ├── bridge.ts           # HTTP client (addon endpoints + optional Debug Bridge)
│   │   ├── types.ts            # Typed return shapes (ground truth)
│   │   ├── offline.ts          # Read-only zotero.sqlite reader (Zotero not running)
│   │   ├── outbox.ts           # Queued note writes, flushed by `note sync`
│   │   └── index.ts            # ZoteroPairClient + createClient()
│   ├── rag/                    # Semantic search module
│   │   ├── constants.ts        # ZPDB_DIR (+ $ZPDB_DIR override), paths, vector ext version
│   │   ├── db.ts               # SQLite + vector ext setup + schema (PRAGMA user_version)
│   │   ├── chunker.ts          # Token-aware markdown/HTML chunking (tables, code, CJK)
│   │   ├── fts.ts              # Keyword-index text (CJK bigrams) + safe MATCH queries
│   │   ├── embed.ts            # Embeddings (5 models, default bekko, 384-dim, per-model pooling/prefix, mirrors)
│   │   ├── ingest.ts           # Notes + per-page text indexing, freshness rules
│   │   ├── query.ts            # Hybrid vector+FTS5+RRF search
│   │   ├── sync.ts             # Zotero → RAG bridge (latest note versions, safe prune)
│   │   └── setup.ts            # `rag setup`: extension, Python env, model, self-test
│   ├── extract/                # Offline PDF → per-page markdown (pymupdf4llm) + cleaning
│   ├── cli/                    # CLI (`zotero-pair <group> <cmd>`)
│   │   ├── index.ts            # Dispatch, structured errors, exit codes
│   │   ├── registry.ts         # Command registry + progressive --help
│   │   └── commands/           # One file per group: status, paper, note, tab, library, rag, ui
│   ├── config.ts               # ~/.zpdb/config.json: note tabs + embedding model
│   ├── addon/                  # Zotero addon TypeScript source
│   │   ├── index.ts            # Lifecycle, state, events, polling
│   │   ├── endpoints.ts        # HTTP endpoint registration
│   │   ├── ui.ts               # Toolbar, buttons, dropdown panels
│   │   ├── data.ts             # PDF extraction, snapshot, search
│   │   └── helpers.ts          # Pure utility functions
│   └── cli.ts                  # bin entry (shim → cli/index.ts)
├── addon/                      # Zotero addon package (XPI content)
│   ├── bootstrap.js            # Zotero entry point
│   ├── manifest.json           # Addon metadata
│   ├── zotero-pair.css         # Toolbar and panel styles
│   └── zotero-pair.js          # ← esbuild output (generated)
├── scripts/
│   ├── build-addon.js          # esbuild bundle + dependency-free .xpi packing (lib/zip.js)
│   ├── install.sh / .ps1       # One-line installers (addon + CLI + search + skills)
│   ├── e2e/                    # install.mjs (installer smoke test), install-zotero.mjs + run.mjs (a real Zotero)
│   ├── rag-eval.js             # Retrieval-quality harness
│   └── dev-reload.js           # Reload a fresh build into a running Zotero (Debug Bridge)
├── .github/workflows/          # ci.yml (tests + e2e on 3 OSes), docs.yml, release.yml
├── skills/                     # Agent skill files (SKILL.md)
├── test/                       # Vitest unit tests
└── docs/                       # VitePress documentation
```

## Build

```bash
npm install                   # install dependencies
npm run build                 # TypeScript → dist/
npm run build:addon           # esbuild addon → addon/zotero-pair.js + XPI
npm run build:all             # both
```

## Testing

```bash
npm run typecheck             # tsc --noEmit
npm test                      # vitest run
npm run test:watch            # vitest watch mode
```

Quality gate: `npm run typecheck && npm test` must pass for every change.

### RAG tests and the quality harness

- `test/rag-pipeline.test.ts` runs the real ingest/query/sync/setup code and the real sqlite-vector extension, with only the neural model replaced by a deterministic hashed-word embedder (no download). It needs the extension in `~/.zpdb` (`npx zotero-pair rag setup`) and skips the database suites without it — except on CI (`CI=true`), where a missing extension is a test failure, so those suites can never be skipped silently.
- `scripts/rag-eval.js` measures real retrieval quality on real papers — chunk sizes, page-reference accuracy, known-item / heading / cue-question recall per search mode, Chinese golden set, speed — for one or several models. Use it whenever you touch chunking, embedding or fusion:

```bash
npm run build
mkdir -p /tmp/zp-eval && cp ~/.zpdb/vector.* /tmp/zp-eval/
ZPDB_DIR=/tmp/zp-eval node scripts/rag-eval.js --key KEY1,KEY2 --cjk \
  --models Xenova/all-MiniLM-L6-v2,hotchpotch/bekko-embedding-v1-a8m
```

`ZPDB_DIR` is mandatory for the harness (it writes `config.json` there when switching models) and it never opens your real `rag.db`. `--key` reads Zotero read-only; `--pdf FILE` needs no Zotero.

### Testing the installers

```bash
npm run build:all && node scripts/e2e/install.mjs
```

runs `install.sh` (`install.ps1` on Windows) against a scratch profile with the xpi and the CLI tarball you just built — what a release ships — and checks that the addon is in place and will be enabled, that `zp` runs, and that a second run changes nothing. CI does this on Linux, macOS and Windows.

To run the installer by hand without touching your real Zotero or global npm, point it at scratch directories (`ZP_PROFILE_DIR`, `ZP_XPI_URL`, `ZP_CLI_PKG`, `ZPDB_DIR`, `NPM_CONFIG_PREFIX`, `HOME`):

```bash
npm run build:all && mkdir -p /tmp/zp-profile
HOME=/tmp/zp-home NPM_CONFIG_PREFIX=/tmp/zp-home/npm ZP_PROFILE_DIR=/tmp/zp-profile \
  ZP_XPI_URL=file://$PWD/dist/zotero-pair.xpi ZP_CLI_PKG="/tmp/$(npm pack --silent --pack-destination /tmp)" \
  ZPDB_DIR=/tmp/zp-data ZP_SKIP_SKILLS=1 bash scripts/install.sh
```

### End-to-end tests (a real Zotero)

`scripts/e2e/run.mjs` runs the **built** addon inside a **real Zotero** and drives the **real CLI** against it — no mocks. It is what CI runs on Linux, macOS and Windows, and it proves, in order:

1. the xpi sideloads into a fresh profile and its endpoints answer with the version from `package.json`;
2. a paper with a PDF can be created through Zotero's own connector API and found with `zp library search`;
3. `zp rag setup` works from scratch (sqlite-vector, private Python venv, default model, self-test) and `zp doctor` is green;
4. a note is written into Zotero (`zp note create --index`) and read back;
5. `zp rag index` extracts every PDF page offline, and hybrid / keyword / vector searches return the **right page number**, respecting `--paper` and `--tab` filters;
6. with Zotero closed the CLI still reads the library and queues a note write; after restarting Zotero, `zp note sync` delivers it.

It uses its own profile, data directory, HTTP port and `ZPDB_DIR`, so it never touches your library or `~/.zpdb`.

```bash
npm run build:all
ZOTERO_BIN="$(npm run -s e2e:install-zotero)" npm run e2e          # macOS / Windows
ZOTERO_BIN="$(npm run -s e2e:install-zotero)" xvfb-run -a npm run e2e   # Linux needs a display
```

`e2e:install-zotero` downloads the latest release (`--channel beta` for the beta), unpacks it under the temp directory and prints the executable path; it never installs system-wide. Useful variables:

| Variable | Effect |
|---|---|
| `E2E_PORT` | HTTP port for the test Zotero (default `23119`). Use `E2E_PORT=23199` to run next to a Zotero you have open |
| `E2E_DIR` | Work directory with the profile and `zotero-N.log` files (default: temp, deleted after a pass) |
| `ZPDB_DIR` | Where the test keeps the RAG data; point it at a persistent folder to reuse the downloaded model |
| `E2E_KEEP=1` | Keep the work directory after a pass |
| `E2E_SKIP_OFFLINE=1` | Skip steps 6 (Zotero close/restart) |
| `E2E_SETUP_TIMEOUT_MIN` | Time limit for the `rag setup` step in minutes (default `15`; raise it on a slow connection) |
| `ZP_E2E_CACHE` | Where the Zotero download is cached |

The first run takes several minutes (Zotero ~110 MB, Python packages, model ~124 MB); later runs reuse the caches.

**Linux without a Linux machine** — OrbStack/Docker works well. Use Ubuntu 24.04 with Node 22, `xvfb` and the GTK libraries listed in `.github/workflows/ci.yml`, mount the repository, and run the same two commands inside; Zotero publishes `linux-arm64` builds, so Apple-silicon hosts run natively.

### Continuous integration

| Workflow | Runs | What it does |
|---|---|---|
| `ci.yml` | every push to `main`, every pull request, weekly | **Unit tests** on Ubuntu, macOS and Windows (typecheck, both builds, the suite with the real sqlite-vector extension, package contents) · **Docs build** · **E2E with Zotero** on all three (above). The weekly run catches a new Zotero release breaking the addon |
| `docs.yml` | push to `main` | Builds and deploys this site to GitHub Pages |
| `release.yml` | tag `vX.Y.Z` | Checks the tag equals `package.json`'s version, runs the gate, attaches `zotero-pair.xpi` to the GitHub release, and publishes to npm when an `NPM_TOKEN` secret exists |

To release: bump the version in `package.json`, `addon/manifest.json` and `addon/update.json` (a test fails if they disagree), commit, then `git tag vX.Y.Z && git push --tags`. The tag runs `release.yml`, which tests, then publishes `zotero-pair.xpi` and `zotero-pair.tgz` (the CLI the installer installs) on the GitHub release — and to npm too when an `NPM_TOKEN` secret exists.

## Installing the Addon for Development

### Method 1: Install your build

```bash
npm run install:addon
```

Builds `dist/zotero-pair.xpi` and runs the real installer with it, so you test the same path users take. Restart Zotero afterwards. Or install by hand: **Tools → Plugins → ⚙ → Install Plugin From File…** → `dist/zotero-pair.xpi`.

### Method 2: Proxy file (loads your working tree)

```bash
npm run install:addon:link
```

Writes a proxy file in Zotero's extensions directory that points at your `addon/` folder, and exempts the profile folder from Zotero's auto-disable (`extensions.autoDisableScopes`, see [Installation](/guide/install)). After a restart Zotero loads whatever `npm run build:addon` last produced.

### Method 3: Reload into a running Zotero (fastest loop)

With the [Debug Bridge](#debug-bridge) set up, one command rebuilds the add-on and installs it into the running Zotero — no restart, no clicking:

```bash
npm run dev:reload
```

See [Reloading your build](#reloading-your-build-npm-run-dev-reload) for what it does and why it isn't a plain `Zotero.DebugBridge.install()`.


## Debug Bridge

The Debug Bridge is a small third-party Zotero add-on by Emiliano Heyns (retorquere). It is maintained inside the [Better BibTeX repository](https://github.com/retorquere/zotero-better-bibtex/tree/master/test/fixtures/debug-bridge) (MIT-licensed) and published on its [`debug-bridge` release](https://github.com/retorquere/zotero-better-bibtex/releases/tag/debug-bridge). It exposes one HTTP endpoint on Zotero's built-in local server:

```
POST http://127.0.0.1:23119/debug-bridge/execute
```

It runs the request body as JavaScript **inside Zotero's privileged process**. Zotero Pair uses it for development only — `zp exec`, `npm run dev:reload` and ad-hoc inspection. **Users never need it:** every `zp` command except `exec` works without it.

::: danger Security — dev profiles only
The bridge executes arbitrary code with full access to your Zotero profile and library. It only listens on `127.0.0.1` and requires a bearer token, but a weak token like `dev` is not a defence against other software on your machine. Install it in a **separate development profile** (or a copy of your library), and uninstall it — or clear the token pref — on any machine whose library you care about. Never distribute Zotero Pair together with it.
:::

### 1. Install the add-on

Download `debug-bridge-*.xpi` from the [upstream release](https://github.com/retorquere/zotero-better-bibtex/releases/tag/debug-bridge) (this project is tested with **3.0.1**, the current version as of May 2026, on Zotero 10.0.6-beta.1). The bridge is a developer tool and is deliberately **not** bundled with or published by Zotero Pair; the repo's `.gitignore` ignores `debug-bridge-*.xpi`, so you can keep a copy in the repo root without committing it.

In Zotero: **Tools → Plugins → ⚙ → Install Plugin From File…** and pick the `.xpi`. It installs without a restart.

### 2. Set the token

A fresh install has **no token**, and the bridge refuses every call until one is set. In Zotero open **Tools → Developer → Run JavaScript** and run:

```js
Zotero.Prefs.set("debug-bridge.token", "dev")
```

This sets `extensions.zotero.debug-bridge.token`. (Alternative: **Settings → Advanced → Config Editor**, create a *new string* preference with that exact name — it doesn't exist until you do.) You can pick any value; the examples below use `dev`, which is also the default of `npm run dev:reload`. Tell the command-line tools about it:

```bash
export ZOTERO_BRIDGE_TOKEN=dev     # add to your shell profile
```

### 3. Verify

```bash
curl -s -X POST \
  -H "Content-Type: text/plain" \
  -H "Authorization: Bearer dev" \
  --data-binary 'return Zotero.version' \
  http://127.0.0.1:23119/debug-bridge/execute
# → "10.0.6-beta.1+77a1c03f7"      (HTTP 201)
```

If that doesn't print a version, find your symptom:

| What you see | Cause | Fix |
|---|---|---|
| `404 Not Found` (`zp exec`: `bridge_not_installed`, exit 4) | Debug Bridge isn't installed/enabled | Step 1 |
| `500 … token not configured` (`bridge_token_unset`, exit 4) | Token pref is empty | Step 2 |
| `401 bearer token required` / `invalid bearer token` (`bridge_token_rejected`, exit 2) | Header missing or wrong | Match `ZOTERO_BRIDGE_TOKEN` to the pref |
| `Connection refused` (`not_connected`, exit 3) | Zotero isn't running (or another port) | Start Zotero; override with `ZOTERO_BASE_URL` |
| `500` with an **empty body** | Wrong `Content-Type` (e.g. `application/javascript`) | Use `text/plain` |
| `script_error`, exit 1 | Your script threw | Read the message; see script rules below |

### Running scripts

Three equivalent ways:

```bash
# 1. The CLI (reads ZOTERO_BRIDGE_TOKEN; prints JSON; exit code ≠ 0 on failure)
zp exec "return Zotero.version"

# 2. curl (see "Verify" above)

# 3. From TypeScript
#    import { ZoteroPairClient } from "zotero-pair";
#    const zp = new ZoteroPairClient({ token: process.env.ZOTERO_BRIDGE_TOKEN });
#    const r = await zp.bridge.execute("return Zotero.version");
```

**Script rules** — the body is run as an **async function body**:

- Use `return` to send a value back. Without it you get `undefined` (an empty result).
- `await` works at the top level.
- The return value is `JSON.stringify`-ed: return plain data, not DOM nodes or Zotero objects.
- Send `Content-Type: text/plain`. Zotero's server rejects `application/javascript` (HTTP 500), even though older bridge docs mention it.
- Globals available: `Zotero`, `Services`, `ChromeUtils`, `Components` — the usual privileged-chrome scope. Your add-on's own variables (like the bootstrap-scoped `ZoteroPair`) are **not** visible; use the handle below.

### The `Zotero.ZoteroPair` handle

While Zotero Pair is running, its live instance is published at `Zotero.ZoteroPair` (and removed on shutdown, following the bridge's own `Zotero.DebugBridge` convention). Useful for inspecting what the add-on thinks is going on:

| Expression | What it tells you |
|---|---|
| `Zotero.ZoteroPair._lastReaderState` | What `zp status` serves: active paper, page, selection, open tabs |
| `Zotero.ZoteroPair._eventBuffer.slice(-5)` | The last events (`item-modify`, `ingest-write`, page changes…) |
| `Zotero.ZoteroPair.version` | Version of the *running* add-on (vs. what you just built) |
| `Zotero.ZoteroPair._currentPaperIndexed` | Whether the UI believes the open paper has been indexed |

Recipes:

```bash
# Is the add-on I just installed the one that's running? How many endpoints?
zp exec 'return { version: Zotero.ZoteroPair.version,
  endpoints: Object.keys(Zotero.Server.Endpoints).filter(k => k.startsWith("/zotero-pair/")).length }'

# Leak check after reloads: each of these must be exactly 1
zp exec 'const d = Zotero.getMainWindow().document;
  return { styles: d.querySelectorAll("#zp-stylesheet").length,
           panels: d.querySelectorAll("#zp-dropdown-panel").length }'

# What PDF.js pages are loaded? (zp paper pages only sees these — others are reported as "not loaded")
zp exec 'const r = Zotero.Reader.getByTabID(Zotero.getMainWindow().Zotero_Tabs.selectedID);
  const pv = r._iframeWindow.wrappedJSObject._reader._primaryView;
  return Object.keys(pv._pdfPages)'
```

#### Testing writes safely

To exercise `zp note create` / `zp note complete` without touching your real papers, create a throwaway parent item, test against it, and permanently erase it afterwards:

```bash
KEY=$(zp exec 'const it = new Zotero.Item("book"); it.setField("title", "ZP-DEV-TEST (delete me)");
  await it.saveTx(); return it.key' | tr -d '"')

zp note complete "$KEY" --catalogue-md cat.md --semantic-md sem.md      # run what you're testing

zp exec "const it = Zotero.Items.getByLibraryAndKey(Zotero.Libraries.userLibraryID, '$KEY');
  await Zotero.Items.erase([it.id, ...it.getNotes()]); return 'erased'"
```

(`Zotero.Items.erase` deletes permanently — it does not go through the trash.)

### Reloading your build (`npm run dev:reload`)

```bash
npm run dev:reload                       # build the add-on, install it, verify it
node scripts/dev-reload.js --no-build    # install the existing dist/zotero-pair.xpi
node scripts/dev-reload.js --xpi /abs/path/to/other.xpi
```

It uses Zotero's real add-on lifecycle — the old version's `shutdown()` runs, then the new `startup()` — so timers, observers, endpoints and injected UI are cleaned up properly. It then waits until the new instance serves requests and prints the result:

```
[dev-reload] Zotero 10.0.6-beta.1+77a1c03f7; Zotero Pair before: v0.1.0, active=true, 29 endpoints
[dev-reload] Zotero accepted v0.1.0
[dev-reload] OK — Zotero Pair v0.1.0 active, 29 endpoints. status: {"plugin":"zotero-pair", …}
```

Environment: `ZOTERO_BRIDGE_TOKEN` (default `dev`), `ZOTERO_BASE_URL` (default `http://127.0.0.1:23119`). Its errors use the same table as above.

::: details Why not `Zotero.DebugBridge.install(xpiPath)`, and why not `loadSubScript`?
- **`Zotero.DebugBridge.install()` is a silent no-op for local files** on current Zotero: it only proceeds when the add-on install is in the `STATE_AVAILABLE` state, but an install created from a local file is `STATE_DOWNLOADED`. Nothing happens and nothing errors. `dev:reload` therefore drives `AddonManager.getInstallForFile(...).install()` itself and waits for `onInstallEnded`.
- **Re-running the built JS with `loadSubScript`** (the old recipe) leaks the previous instance — its poll timer, notifier and injected DOM stay alive — and duplicates endpoints. Use `dev:reload`.
:::

## Debugging

### Runtime logs

View in Zotero: **Help → Debug Output Logging → View Output**. The add-on logs with the `[ZoteroPair]` prefix.

### Quality gate

Before committing:

```bash
npm run typecheck && npm test
```

then `npm run dev:reload` and a quick `zp doctor` against the live Zotero.
