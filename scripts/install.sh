#!/usr/bin/env bash
set -euo pipefail

# Zotero Pair installer — macOS and Linux (Windows: scripts/install.ps1).
#
#   1. Zotero addon      install, or update to the latest release
#   2. RAG semantic search   `zotero-pair rag setup`: sqlite-vector extension, pymupdf4llm in a private
#                            Python env, embedding model, self-test (every step is idempotent)
#   3. Agent skills      `npx skills add` (user-level, non-interactive)
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.sh | bash
#
# Options (environment variables):
#   ZP_SKIP_RAG=1      skip step 2 (no semantic search; the addon + CLI work without it)
#   ZP_NO_PYTHON=1     step 2 without the Python environment (full-text indexing then sees only pages near the viewport)
#   ZP_MODEL=<id>      embedding model (default: hotchpotch/bekko-embedding-v1-a8m, multilingual; see `zotero-pair rag models`)
#   ZP_SKIP_SKILLS=1   skip step 3
#   ZP_PROFILE_DIR=…   Zotero profile directory (default: auto-detected)
#   ZP_XPI_URL=…       addon URL (default: latest GitHub release; file:// works)
#   ZP_CLI=…           command that runs the CLI (default: npx --yes zotero-pair)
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
command -v curl > /dev/null 2>&1 || fail "curl is required."

case "$(uname -s)" in
  Darwin) PLATFORM="macos" ;;
  Linux)  PLATFORM="linux" ;;
  *)      fail "Unsupported OS: $(uname -s). Windows: use scripts/install.ps1 (see https://yuanjua.github.io/zotero-pair/guide/install)." ;;
esac

CLI="${ZP_CLI:-npx --yes zotero-pair}"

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

# ── Step 1: addon (install or update) ──

XPI_URL="${ZP_XPI_URL:-https://github.com/yuanjua/zotero-pair/releases/latest/download/zotero-pair.xpi}"
TARGET="$EXTENSIONS_DIR/zotero-pair@zotero-pair.dev.xpi"
TMP_XPI="$(mktemp -t zotero-pair-xpi.XXXXXX)"
trap 'rm -f "$TMP_XPI"' EXIT

info "Step 1/3: Zotero addon"
if curl -fsSL -o "$TMP_XPI" "$XPI_URL" 2>/dev/null; then
  if [ -f "$TARGET" ] && cmp -s "$TMP_XPI" "$TARGET"; then
    ok "Addon is up to date"
  else
    [ -f "$TARGET" ] && UPDATED=1 || UPDATED=0
    cp "$TMP_XPI" "$TARGET" && chmod 644 "$TARGET"
    if [ "$UPDATED" = 1 ]; then ok "Addon updated — restart Zotero to load the new version"; else ok "Addon installed — restart Zotero to load it"; fi
  fi
elif [ -f "$TARGET" ]; then
  warn "Could not download the latest addon; keeping the installed one."
else
  warn "Could not download the addon from $XPI_URL"
  echo "    Manual install: download zotero-pair.xpi from https://github.com/yuanjua/zotero-pair/releases"
  echo "    then Zotero → Tools → Add-ons → ⚙ → Install Add-on From File…"
fi

# ── Step 2: RAG (extension + Python env + model + self-test) ──

info "Step 2/3: RAG semantic search"
if [ "${ZP_SKIP_RAG:-}" = "1" ]; then
  warn "Skipped (ZP_SKIP_RAG=1). Enable later with: npx zotero-pair rag setup"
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

# ── Step 3: agent skills ──

info "Step 3/3: Agent skills"
if [ "${ZP_SKIP_SKILLS:-}" = "1" ]; then
  warn "Skipped (ZP_SKIP_SKILLS=1)."
elif npx --yes skills add yuanjua/zotero-pair -g -y </dev/null > /dev/null 2>&1; then
  ok "Skills installed for your agents"
else
  warn "Could not install the skills automatically. Run: npx skills add yuanjua/zotero-pair"
fi

# ── Summary ──

echo ""
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${GREEN}  Zotero Pair installed${NC}"
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo "  Next steps:"
echo "    1. Restart Zotero and open a PDF"
echo "    2. Check everything:   npx zotero-pair doctor"
echo ""
echo "  Then tell your agent:"
echo "    \"Index this paper\"          → zotero-pair-note"
echo "    \"Index this collection\"     → zotero-pair-note-collection"
echo "    \"Search my papers for …\"    → zotero-pair-rag"
echo ""
echo "  Docs: https://yuanjua.github.io/zotero-pair/"
echo ""
