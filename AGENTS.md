# Zotero Pair

A Zotero addon that exposes the reader over Zotero's local HTTP server, a CLI (`zp`) that agents call, a local RAG index, and the skills that teach agents to use them.

| Path | What it is |
|---|---|
| `src/addon/` | Runs **inside Zotero** (no Node APIs). Bundled by esbuild into `addon/zotero-pair.js`; not part of `tsconfig.json` |
| `src/sdk/` | HTTP client for the addon, the read-only `zotero.sqlite` fallback, the offline write queue |
| `src/cli/` | The CLI. One file per command group in `src/cli/commands/` |
| `src/rag/`, `src/extract/` | Local hybrid search and PDF-to-Markdown extraction |
| `skills/` | `SKILL.md` files that agents load. What agents actually read, so they must stay correct |
| `scripts/` | Installers (`install.sh`, `install.ps1`), build scripts, the end-to-end tests in `scripts/e2e/` |
| `docs/` | VitePress site |

# Commands

* `npm run typecheck && npm test` must pass for every change. `npm run build:all` builds the CLI and `dist/zotero-pair.xpi`.
* `npm run install:addon` installs your build into Zotero through the real installer. Restart Zotero afterwards.
* `node scripts/e2e/install.mjs` after touching `scripts/install.*` or the release artifacts. `npm run e2e` (a real Zotero) after touching the addon's endpoints or anything the CLI relies on them for.

# Coding guidelines

* Prioritize correctness and clarity. Speed and efficiency are secondary unless a task says otherwise.
* Do not write comments that summarize the code. A comment explains *why* when the reason is tricky or non-obvious, such as a Zotero quirk, a platform difference, or an ordering constraint.
* Prefer implementing functionality in an existing file unless it is a new logical component. Avoid many small files.
* Never swallow errors in the CLI, SDK or RAG code. Throw a `CliError` with a stable `code`, a `suggestion` the user can act on, and the right exit code (`EXIT_CODES` in `src/cli/output.ts`). In the addon an empty `catch` is acceptable only for teardown races with Zotero's own objects ("dead object" on a closing reader), and then it says so.
* Use full words for names (`queue`, not `q`).
* Avoid creative additions unless explicitly requested. A bug fix does not need a refactor around it.
* Every listener the addon attaches to a Zotero window goes through `listen()` in `src/addon/ui.ts`, and every element it injects is removed by `removeInjectedUI()`, so uninstalling, upgrading and reloading leave nothing behind.
* Users should never have to change a Zotero setting for Zotero Pair to work. If something seems to need one, fix the cause instead. The one exception is the profile's `extensions.autoDisableScopes`, which the installer sets.

# CLI, skills and docs move together

* Every command takes `--json` and uses the exit codes in `src/cli/output.ts`. A command declares its `usage`, `flags` and `examples` in the registry; `--help` is generated from them.
* Skills and docs show commands as `npx zotero-pair <command> --flag`. `test/docs.test.ts` checks every one of them against the registry, so renaming a command or flag means updating `skills/`, `docs/` and the README in the same change. Run `npm test` to find what you missed.
* Environment variables and config keys that the code reads must be documented; the same test checks that too.
* `scripts/install.sh` and `scripts/install.ps1` do the same four steps and take the same options. Change both, and the install guide, together.

# Tests

* Add or update a test for non-trivial changes. Tests live in `test/`, run with Vitest, and never need a running Zotero; the end-to-end suite in `scripts/e2e/` is the one that does.
* The RAG tests use a deterministic stand-in for the embedding model. Do not make a unit test download anything.

# Git

* Write commit messages as an imperative summary of what changed and why. Do not add attribution trailers (`Co-authored-by:`, "Generated with …") to commits, pull requests or release notes.
* Keep personal files out of the repo: `.zotero-pair.json`, `.env*`, and developer tools such as the Debug Bridge `.xpi` are ignored for that reason.
