# RAG Search — Install, Configure, Maintain

Zotero Pair can index your papers into a **local** search database and answer questions across your whole library — semantic ("papers that explain why dead latents hurt"), keyword (exact terms and names) or both at once. Everything runs on your machine; nothing is uploaded. The network is used only to download software once (see [Network use](#network-use)).

## What gets indexed

For every paper you index, Zotero Pair stores two kinds of sources:

| Source (`sourceType`) | Comes from | What a hit gives you |
|---|---|---|
| `semantic_index`, `catalogue`, and any [custom note tab](/reference/cli#tab) | The notes your agent writes with the skills (Catalogue, Semantic Index, your own tabs) | Cornell cue question, explanation, summary — the richest, most compact answers |
| `page_text` | The paper's **full PDF text**, extracted offline | Exact passages with the **page number** and the section heading they belong to |

Details that matter for quality:

- **Full text is extracted page by page**, so every `page_text` hit carries the exact page. Tables stay together (split by rows with the header repeated), code blocks stay intact, figure noise (axis labels, image links) is removed.
- **Chunks fit the model.** Chunks target ~200 and never exceed ~400 tokens; Chinese/Japanese text is measured per character, so it cannot silently overflow the embedding window.
- **Only the newest version of each note is indexed.** `Catalogue v1/v2/v3` → only `v3` is searchable; older ones are removed on the next sync. Notes you delete in Zotero disappear from the index too.
- **Re-indexing is incremental.** Unchanged notes and pages are skipped (no embedding work); changed ones are replaced atomically.

## Install

### One command

```bash
npx zotero-pair rag setup
```

It is **idempotent** — run it again any time and it only does what is missing:

| Step | What it does | Where | Size |
|---|---|---|---|
| 1. `sqlite-vector` | Downloads the [sqliteai/sqlite-vector](https://github.com/sqliteai/sqlite-vector) 1.1.0 extension for your platform | `~/.zpdb/vector.{dylib,so,dll}` | 0.2 MB |
| 2. `pymupdf4llm` | Creates a **private** Python environment and installs the PDF extractor (your system Python is never modified). Skipped when a Python with `pymupdf4llm` is already found | `~/.zpdb/.venv` | ~270 MB |
| 3. Embedding model | Downloads the model once and loads it | `~/.zpdb/models` | 124 MB (default) – 448 MB |
| 4. Self-test | Indexes two tiny documents in a throw-away database and checks vector, keyword, hybrid and filtered search | temp dir | — |

Options:

```bash
npx zotero-pair rag setup --model Xenova/multilingual-e5-small   # choose (and save) the embedding model
npx zotero-pair rag setup --no-python                            # skip step 2
npx zotero-pair rag setup --force                                # re-download the extension
```

Exit code `0` means ready; `4` means a required step failed (the output says which and how to fix it). Skipping Python is not an error: full-text indexing then falls back to the pages PDF.js has loaded near your viewport, and says so.

Not sure it worked? `npx zotero-pair doctor` checks every piece.

### With the installer script

[`scripts/install.sh`](/guide/install#one-line-installer) (macOS/Linux) and `install.ps1` (Windows) install the addon, run exactly this command, and add the agent skills — in one go.

### Requirements

| | |
|---|---|
| Node.js | 18+ |
| Python | 3.11+ — **optional**, only for offline full-text extraction (step 2) |
| Disk | ~0.4 GB for the defaults, plus ~1 MB of index and ~2 MB of extraction cache per paper |
| Platforms | macOS (Apple Silicon, Intel), Linux (x86_64, ARM64), Windows (x86_64) |

### Manual install

Only needed if you cannot reach GitHub, or want to see what `rag setup` does.

::: details sqlite-vector by hand

Zotero Pair uses [sqliteai/sqlite-vector](https://github.com/sqliteai/sqlite-vector), **not** `sqlite-vec` (a `vec0.*` file will not work). The release archive contains `vector.dylib` / `vector.so` / `vector.dll`, which must end up directly in `~/.zpdb/`.

::: code-group

```bash [macOS (Apple Silicon)]
mkdir -p ~/.zpdb
curl -L -o /tmp/sqlite-vector.tar.gz \
  https://github.com/sqliteai/sqlite-vector/releases/download/1.1.0/vector-macos-arm64-1.1.0.tar.gz
tar xzf /tmp/sqlite-vector.tar.gz -C ~/.zpdb
xattr -d com.apple.quarantine ~/.zpdb/vector.dylib 2>/dev/null
```

```bash [macOS (Intel)]
mkdir -p ~/.zpdb
curl -L -o /tmp/sqlite-vector.tar.gz \
  https://github.com/sqliteai/sqlite-vector/releases/download/1.1.0/vector-macos-x86_64-1.1.0.tar.gz
tar xzf /tmp/sqlite-vector.tar.gz -C ~/.zpdb
xattr -d com.apple.quarantine ~/.zpdb/vector.dylib 2>/dev/null
```

```bash [Linux (x86_64)]
mkdir -p ~/.zpdb
curl -L -o /tmp/sqlite-vector.tar.gz \
  https://github.com/sqliteai/sqlite-vector/releases/download/1.1.0/vector-linux-x86_64-1.1.0.tar.gz
tar xzf /tmp/sqlite-vector.tar.gz -C ~/.zpdb
```

```bash [Linux (ARM64)]
mkdir -p ~/.zpdb
curl -L -o /tmp/sqlite-vector.tar.gz \
  https://github.com/sqliteai/sqlite-vector/releases/download/1.1.0/vector-linux-arm64-1.1.0.tar.gz
tar xzf /tmp/sqlite-vector.tar.gz -C ~/.zpdb
```

```powershell [Windows]
mkdir $env:USERPROFILE\.zpdb -Force
Invoke-WebRequest -Uri "https://github.com/sqliteai/sqlite-vector/releases/download/1.1.0/vector-windows-x86_64-1.1.0.tar.gz" -OutFile "$env:TEMP\sqlite-vector.tar.gz"
tar xzf "$env:TEMP\sqlite-vector.tar.gz" -C "$env:USERPROFILE\.zpdb"
```

:::

::: details Python environment by hand

Any Python that can `import pymupdf4llm` is found automatically. Searched in order: `./.venv`, the Zotero Pair install's `.venv`, `~/.zpdb/.venv`, then `python3` on your `PATH`. `rag setup` itself needs Python **3.11 or newer** to build its private environment (`pymupdf4llm` 2.x requires it). It looks at `python3`, `python3.12`, `python3.13`, `python3.11`, `python3.14` (Windows: `py -3`, `python`, `py -3.12` …) and tries the usable ones from most to least reliable: **3.12, 3.13, 3.11, 3.14**, and only then anything newer. The newest Python releases come first to lack wheels for dependencies such as `onnxruntime`, which would otherwise leave an empty `pymupdf4llm` behind, so after every install it checks that `import pymupdf4llm` really works and moves on to the next interpreter if it does not. If only an older Python is found it says so and tells you what to install.

```bash
python3 -m venv ~/.zpdb/.venv
~/.zpdb/.venv/bin/python -m pip install pymupdf4llm        # Windows: %USERPROFILE%\.zpdb\.venv\Scripts\python.exe
```

:::

::: details Embedding model by hand

Models come from Hugging Face (`<model id>` such as `hotchpotch/bekko-embedding-v1-a8m`) and are cached under `~/.zpdb/models/<owner>/<name>/`. Copy a model folder there from another machine and it is used as-is, with no network access.

:::

### Network use

| What | Used for | Honours proxy variables? | Alternative when blocked |
|---|---|---|---|
| `curl` → GitHub | sqlite-vector download | Yes (`HTTPS_PROXY`) | `ZP_VECTOR_URL=<mirror url>` or the manual steps above |
| `pip` → PyPI | `pymupdf4llm` | Yes | `--no-python`, or install it yourself |
| Node → Hugging Face | embedding model, once | **No** (Node's `fetch`) | `HF_ENDPOINT=https://hf-mirror.com` (or any mirror), or copy a model folder |

After setup, **no network is needed** for indexing or searching.

## Use it

```bash
# Index (notes + full text)
npx zotero-pair rag index                       # the paper open in the reader
npx zotero-pair rag index KEY                   # one paper
npx zotero-pair rag index --keys K1,K2,K3       # several in one process (model loaded once)
npx zotero-pair rag index-collection COLLECTION_KEY
npx zotero-pair rag index KEY --notes-only      # skip the PDF text (fast)

# Search
npx zotero-pair rag search "why do dead latents hurt?" --limit 5
npx zotero-pair rag search "TopK" --mode fts --paper KEY     # exact words, one paper
npx zotero-pair rag search "ablation table" --tab experiments

# Look after it
npx zotero-pair rag stats --by-tab
npx zotero-pair rag prune                       # forget papers deleted from Zotero
```

Indexing speed (default model, CPU): about 27 chunks/s once the model is loaded; extracting a 34-page paper takes ~20 s the first time and is cached afterwards.

### Choosing a search mode

| Mode | Best for | Measured on 4 real papers (page-level, `R@1` / `R@5`) |
|---|---|---|
| `hybrid` (default) | Questions and mixed needs; the safe choice | 67% / 90% |
| `vector` | Conceptual questions, other-language or cross-lingual queries | 47% / 72% |
| `fts` | **Exact terms, names, equations, quotes** | 97% / 100% |

Those numbers are for *known-item* queries — a 12-word excerpt with 30% of the words dropped — where wording overlaps the page, which favours keyword search. Evidence for paraphrased questions is thinner: the 6 Cornell cue questions in our notes landed on a cited page within the top five in 33–67% of cases in every mode — too few to rank the modes. Rule of thumb: **know the words → `--mode fts`; know the idea → default**. In hybrid mode the right *paper* ranks first for 88–100% of these queries with every model, and the right *page* is within the top five for 83–100%.

## Embedding models

All five produce 384-dimensional vectors, so the same database layout works for each. List them with `npx zotero-pair rag models`.

| Model | Languages | Download | Index speed | Notes |
|---|---|---|---|---|
| `hotchpotch/bekko-embedding-v1-a8m` *(default)* | 100+ | 124 MB | 27 chunks/s | Small, fast, and the best English *and* multilingual scores in our tests — one model for any language mix |
| `Xenova/all-MiniLM-L6-v2` | English | 86 MB | 26 chunks/s | Smallest download, English only. **Weak on Chinese** (vector `R@1` 50% on our Chinese set; English→Chinese 25%, near chance) |
| `Xenova/multilingual-e5-small` | 100+ | 448 MB | 12 chunks/s | Widely validated multilingual model; uses `query:`/`passage:` prefixes (applied automatically) |
| `Xenova/paraphrase-multilingual-MiniLM-L12-v2` | 50+ | 448 MB | 13 chunks/s | Cross-lingual; weakest of the multilingual models on English passages |
| `onnx-community/granite-embedding-97m-multilingual-r2-ONNX` | 200+ | 372 MB | 10 chunks/s | Slowest; long context. Uses CLS pooling (handled automatically) |

Measured with `scripts/rag-eval.js` on four English papers (488 page chunks) and eight Chinese passages with Chinese and English queries (single run, `n` is small — read differences under ~10 points as noise):

| Model | English span `R@5` vector / hybrid | English heading `R@1` vector | Chinese→Chinese `R@1` vector / keyword | English→Chinese `R@1` vector |
|---|---|---|---|---|
| all-MiniLM-L6-v2 | 72% / 90% | 43% | 50% / 100% | 25% |
| bekko-embedding-v1-a8m | 78% / 92% | 50% | 100% / 100% | 100% |
| multilingual-e5-small | 68% / 100% | 57% | 100% / 100% | 100% |
| paraphrase-multilingual-MiniLM-L12-v2 | 58% / 88% | 57% | 100% / 100% | 100% |
| granite-embedding-97m-multilingual-r2 | 55% / 85% | 53% | 100% / 100% | 100% |

**Recommendation:** keep the default — it was at least as good as the English-only `MiniLM` on English and far better on Chinese, at the same speed. Choose `Xenova/all-MiniLM-L6-v2` only if you want the smallest download and read English exclusively, or `Xenova/multilingual-e5-small` if you prefer a more widely validated multilingual model (it is 3.6× larger and about half as fast).

Keyword search handles Chinese and Japanese too: those scripts are indexed as overlapping character pairs, so a query for a phrase finds it inside longer sentences.

### Switching models

```bash
npx zotero-pair rag set-model Xenova/multilingual-e5-small   # saves the choice, prints the config path
npx zotero-pair rag reindex                                  # re-embeds everything (notes + the pages you had indexed)
```

Until you re-index, vectors made by the old model are **ignored** by vector search (mixing models would silently return garbage) while keyword search keeps working; `rag stats` and `doctor` show how many chunks are waiting. New sources are embedded with the new model immediately.

## Configuration

### Files and variables

Zotero Pair reads one config file, the first of:

1. `$ZP_CONFIG_PATH`
2. `./.zotero-pair.json` — project-local (git-ignored by this repo)
3. `~/.zpdb/config.json`

```json
{
  "model": "Xenova/multilingual-e5-small",
  "tabs": [
    { "id": "experiments", "label": "Experiments", "tag": "ZP-Tab:experiments",
      "titleTemplate": "Experiments", "description": "Ablation tables and metrics",
      "rag": { "enabled": true } }
  ]
}
```

| Key | Meaning | Managed by |
|---|---|---|
| `model` | Embedding model id (default `hotchpotch/bekko-embedding-v1-a8m`) | `rag set-model` |
| `tabs[]` | Custom note tabs next to the built-in `catalogue` and `semantic_index`; `rag.enabled: false` keeps a tab out of the index | `tab add` / `tab remove` |

Environment variables:

| Variable | Default | Effect |
|---|---|---|
| `ZPDB_DIR` | `~/.zpdb` | Moves **all** Zotero Pair data (index, extension, models, extraction cache, Python env, config, offline write queue) |
| `ZP_CONFIG_PATH` | — | Use this config file instead of the search above |
| `HF_ENDPOINT` | `https://huggingface.co` | Hugging Face mirror for the model download, e.g. `https://hf-mirror.com` |
| `ZP_VECTOR_URL` | GitHub release | Download URL for the sqlite-vector archive (mirror) |
| `ZOTERO_BASE_URL` | `http://localhost:23119` | Where the Zotero addon listens |
| `ZOTERO_DATA_DIR` | auto-detected | Zotero data directory for the [offline fallback](/guide/how-it-works) |
| `ZOTERO_BRIDGE_TOKEN` | — | Debug Bridge token — [developers only](/guide/development#debug-bridge) |

### What lives in `~/.zpdb`

```
~/.zpdb/
├── vector.dylib | .so | .dll   sqlite-vector extension
├── rag.db                      the index — a rebuildable cache (Zotero is the source of truth)
├── config.json                 model + custom tabs
├── models/                     downloaded embedding models
├── extracted/<pdf>_<hash>/     offline PDF extraction cache (markdown + images)
├── scripts/                    the extractor's generated Python helper
├── .venv/                      private Python environment (pymupdf4llm)
└── pending-writes/             note writes queued while Zotero was closed
```

Everything except `config.json` and `pending-writes/` can be deleted safely; the next run recreates it.

## Troubleshooting

| Symptom | Cause → fix |
|---|---|
| `sqlite-vector not found` | `npx zotero-pair rag setup`. (A `vec0.*` file is the wrong project.) |
| macOS: "cannot be opened because the developer cannot be verified" | `xattr -d com.apple.quarantine ~/.zpdb/vector.dylib` (`rag setup` does this for you) |
| `RAG database … outdated schema` | The index is a cache: delete `~/.zpdb/rag.db`, then `rag index-collection` |
| Setup: download failed | GitHub unreachable → set `ZP_VECTOR_URL` to a mirror, or follow the manual steps. Model unreachable → `HF_ENDPOINT=https://hf-mirror.com` |
| Setup: "could not create venv" on Debian/Ubuntu | `sudo apt install python3-venv`, then re-run |
| `paper read` / indexing warns "Only N/M pages were readable" | No `pymupdf4llm` found, so only pages near the viewport are available → `npx zotero-pair rag setup` |
| N chunks "embedded with a different model" | You switched models → `npx zotero-pair rag reindex` |
| Search finds nothing | `rag stats` (0 papers? index first) · try `--mode fts` for exact words · is the paper's tab excluded (`rag.enabled: false`)? |
| First run is slow | The model downloads once (86–448 MB); see progress on stderr |
