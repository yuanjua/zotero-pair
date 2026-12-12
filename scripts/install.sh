#!/usr/bin/env bash
set -euo pipefail

# Zotero Pair installer — macOS and Linux (Windows: scripts/install.ps1).
#
#   1. Addon    zotero-pair.xpi into the Zotero profile; enabled on the next start (installs or updates)
#   2. CLI      `zp` and `zotero-pair` on your PATH, from the release tarball (no npm registry involved)
#   3. Search   `npx zotero-pair rag setup`: sqlite-vector, pymupdf4llm in a private Python env, embedding model, self-test
#   4. Skills   `npx skills add`, for every agent on this machine
#
# Every step is idempotent, so re-running is also how you update. Usage:
#   curl -fsSL https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.sh | bash
#
# Options (environment variables):
#   ZP_SKIP_RAG=1      skip step 3 (no semantic search; the addon and CLI work without it)
#   ZP_NO_PYTHON=1     step 3 without the Python environment (full-text indexing then sees only pages near the viewport)
#   ZP_MODEL=<id>      embedding model (default: hotchpotch/bekko-embedding-v1-a8m; see `npx zotero-pair rag models`)
#   ZP_SKIP_SKILLS=1   skip step 4
#   ZP_PROFILE_DIR=…   Zotero profile directory (default: auto-detected)
#   ZP_XPI_URL=…       addon URL (default: latest GitHub release; file:// works)
#   ZP_CLI_PKG=…       what `npm install -g` installs in step 2 (default: latest GitHub release tarball; a path works)
#   ZP_CLI=…           command that runs an already-installed CLI; skips step 2 (used to test an unreleased build)
#   HF_ENDPOINT=…      Hugging Face mirror for the model download, e.g. https://hf-mirror.com
#   ZPDB_DIR=…         where RAG data lives (default: ~/.zpdb)

BLUE='\033[0;34m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; NC='\033[0m'
info()  { echo -e "${BLUE}[zotero-pair]${NC} $*"; }
ok()    { echo -e "${GREEN}[✓]${NC} $*"; }
warn()  { echo -e "${YELLOW}[!]${NC} $*"; }
fail()  { echo -e "${RED}[✗]${NC} $*" >&2; exit 1; }

# ── Prerequisites ──

command -v node > /dev/null 2>&1 || fail "Node.js 18+ is required. Install it from https://nodejs.org"
NODE_V=$(node -v | sed 's/v//' | cut -d. -f1)
[ "$NODE_V" -ge 18 ] 2>/dev/null || fail "Node.js 18+ is required (you have $(node -v)). Install it from https://nodejs.org"
command -v npm > /dev/null 2>&1 || fail "npm is required (it ships with Node.js)."
command -v curl > /dev/null 2>&1 || fail "curl is required."

case "$(uname -s)" in
  Darwin) PLATFORM="macos" ;;
  Linux)  PLATFORM="linux" ;;
  *)      fail "Unsupported OS: $(uname -s). Windows: use scripts/install.ps1 (see https://yuanjua.github.io/zotero-pair/guide/install)." ;;
esac

# ── Zotero profile ──

find_zotero_profile() {
  if [ -n "${ZP_PROFILE_DIR:-}" ]; then echo "$ZP_PROFILE_DIR"; return; fi
  local profiles_dir
  case "$PLATFORM" in
    macos) profiles_dir="$HOME/Library/Application Support/Zotero/Profiles" ;;
    linux) profiles_dir="$HOME/.zotero/zotero" ;;
  esac
  [ -d "$profiles_dir" ] || fail "Zotero profile not found at $profiles_dir. Is Zotero installed and started at least once? (or set ZP_PROFILE_DIR)"
  local profile=""
  for d in "$profiles_dir"/*.default*; do [ -d "$d" ] && profile="$d" && break; done
  if [ -z "$profile" ]; then for d in "$profiles_dir"/*/; do [ -d "$d" ] && profile="${d%/}" && break; done; fi
  [ -n "$profile" ] || fail "No Zotero profile found in $profiles_dir"
  echo "$profile"
}

PROFILE_DIR=$(find_zotero_profile)
EXTENSIONS_DIR="$PROFILE_DIR/extensions"
mkdir -p "$EXTENSIONS_DIR"
ok "Zotero profile: $(basename "$PROFILE_DIR")"

WORK_DIR="$(mktemp -d -t zotero-pair.XXXXXX)"
trap 'rm -rf "$WORK_DIR"' EXIT

# ── Step 1: addon (install or update) ──

XPI_URL="${ZP_XPI_URL:-https://github.com/yuanjua/zotero-pair/releases/latest/download/zotero-pair.xpi}"
TARGET="$EXTENSIONS_DIR/zotero-pair@zotero-pair.dev.xpi"
TMP_XPI="$WORK_DIR/zotero-pair.xpi"

info "Step 1/4: Zotero addon"
if curl -fsSL -o "$TMP_XPI" "$XPI_URL" 2>/dev/null; then
  if [ -f "$TARGET" ] && cmp -s "$TMP_XPI" "$TARGET"; then
    ok "Addon is up to date"
  else
    [ -f "$TARGET" ] && UPDATED=1 || UPDATED=0
    cp "$TMP_XPI" "$TARGET" && chmod 644 "$TARGET"
    if [ "$UPDATED" = 1 ]; then ok "Addon updated — restart Zotero to load the new version"; else ok "Addon installed — restart Zotero to load it"; fi
  fi
  # Zotero ships extensions.autoDisableScopes=15, which leaves an add-on that did not come through its own Plugins
  # window disabled ("foreign install") until someone approves it by hand. 14 is the same minus the profile scope.
  USER_JS="$PROFILE_DIR/user.js"
  if ! grep -qs 'extensions\.autoDisableScopes' "$USER_JS"; then
    printf '\nuser_pref("extensions.autoDisableScopes", 14); // Zotero Pair: enable the add-on placed in this profile\n' >> "$USER_JS"
  fi
elif [ -f "$TARGET" ]; then
  warn "Could not download the latest addon; keeping the installed one."
else
  warn "Could not download the addon from $XPI_URL"
  echo "    Manual install: download zotero-pair.xpi from https://github.com/yuanjua/zotero-pair/releases"
  echo "    then Zotero → Tools → Plugins → ⚙ → Install Plugin From File…"
fi

# ── Step 2: CLI ──

CLI="${ZP_CLI:-}"
CLI_PKG="${ZP_CLI_PKG:-https://github.com/yuanjua/zotero-pair/releases/latest/download/zotero-pair.tgz}"
NPM_LOG="$WORK_DIR/npm.log"

info "Step 2/4: Command-line tool"
if [ -n "$CLI" ]; then
  ok "Using ZP_CLI ($CLI)"
else
  BIN=""
  if npm install -g "$CLI_PKG" > "$NPM_LOG" 2>&1; then
    BIN="$(npm prefix -g)/bin"
  elif npm install -g --prefix "$HOME/.local" "$CLI_PKG" >> "$NPM_LOG" 2>&1; then
    BIN="$HOME/.local/bin" # the Node install owns a root-only prefix (macOS .pkg, distro packages): use a per-user one
  fi
  if [ -n "$BIN" ] && [ -x "$BIN/zp" ]; then
    CLI="$BIN/zp"
    ok "Installed zp and zotero-pair in $BIN"
    case ":$PATH:" in *":$BIN:"*) ;; *) warn "$BIN is not on your PATH — add it so your agent can run zp" ;; esac
  else
    tail -n 8 "$NPM_LOG" 2>/dev/null | sed 's/^/    /' || true
    warn "Could not install the CLI from $CLI_PKG. Search setup is skipped; retry: npm install -g $CLI_PKG"
  fi
fi

# ── Step 3: RAG (extension + Python env + model + self-test) ──

info "Step 3/4: RAG semantic search"
if [ "${ZP_SKIP_RAG:-}" = "1" ]; then
  warn "Skipped (ZP_SKIP_RAG=1). Enable later with: npx zotero-pair rag setup"
elif [ -z "$CLI" ]; then
  warn "Skipped (no CLI). Enable later with: npx zotero-pair rag setup"
else
  RAG_ARGS=()
  [ -n "${ZP_MODEL:-}" ] && RAG_ARGS+=(--model "$ZP_MODEL")
  [ "${ZP_NO_PYTHON:-}" = "1" ] && RAG_ARGS+=(--no-python)
  # shellcheck disable=SC2086
  if $CLI rag setup ${RAG_ARGS[@]+"${RAG_ARGS[@]}"} </dev/null; then
    ok "RAG is ready"
  else
    warn "RAG setup did not finish (see above). Everything else works; re-run just this step with: npx zotero-pair rag setup"
  fi
fi

# ── Step 4: agent skills ──

info "Step 4/4: Agent skills"
if [ "${ZP_SKIP_SKILLS:-}" = "1" ]; then
  warn "Skipped (ZP_SKIP_SKILLS=1)."
elif npx --yes skills add yuanjua/zotero-pair -g -y </dev/null > /dev/null 2>&1; then
  ok "Skills installed for your agents"
else
  warn "Could not install the skills automatically. Run: npx skills add yuanjua/zotero-pair"
fi

# ── Summary ──

echo ""
echo -e "${GREEN}Zotero Pair installed.${NC} Next:"
echo "  1. Restart Zotero and open a PDF"
echo "  2. Check everything:  npx zotero-pair doctor"
echo ""
echo "  Docs: https://yuanjua.github.io/zotero-pair/"
