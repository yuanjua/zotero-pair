# Zotero Pair installer for Windows (macOS/Linux: scripts/install.sh).
#
#   1. Zotero addon          install, or update to the latest release
#   2. RAG semantic search   `zotero-pair rag setup`: sqlite-vector extension, pymupdf4llm in a private
#                            Python env, embedding model, self-test (every step is idempotent)
#   3. Agent skills          `npx skills add` (user-level, non-interactive)
#
# Usage:  irm https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.ps1 | iex
#
# Options (environment variables, set before running):
#   $env:ZP_SKIP_RAG=1      skip step 2 (no semantic search; the addon + CLI work without it)
#   $env:ZP_NO_PYTHON=1     step 2 without the Python environment
#   $env:ZP_MODEL=<id>      embedding model (default: hotchpotch/bekko-embedding-v1-a8m, multilingual)
#   $env:ZP_SKIP_SKILLS=1   skip step 3
#   $env:ZP_PROFILE_DIR=…   Zotero profile directory (default: auto-detected)
#   $env:ZP_XPI_URL=…       addon URL (default: latest GitHub release)
#   $env:ZP_CLI=…           command that runs the CLI (default: npx --yes zotero-pair)
#   $env:HF_ENDPOINT=…      Hugging Face mirror for the model download, e.g. https://hf-mirror.com
#   $env:ZPDB_DIR=…         where RAG data lives (default: %USERPROFILE%\.zpdb)

$ErrorActionPreference = "Stop"

function Write-Info  { Write-Host "[zotero-pair] " -ForegroundColor Blue -NoNewline; Write-Host $args }
function Write-Ok    { Write-Host "[OK] " -ForegroundColor Green -NoNewline; Write-Host $args }
function Write-Warn  { Write-Host "[!] " -ForegroundColor Yellow -NoNewline; Write-Host $args }
function Write-Fail  { Write-Host "[X] " -ForegroundColor Red -NoNewline; Write-Host $args; exit 1 }

# Run a native command without PowerShell turning its stderr progress output into terminating errors.
function Invoke-Native([string]$Command) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try { Invoke-Expression $Command; return ($LASTEXITCODE -eq 0) } finally { $ErrorActionPreference = $prev }
}

# ── Prerequisites ──

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Fail "Node.js 18+ is required. Install it from https://nodejs.org"
}
$nodeMajor = [int]((node -v) -replace "^v", "" -split "\.")[0]
if ($nodeMajor -lt 18) { Write-Fail "Node.js 18+ is required (you have $(node -v))." }

$Cli = if ($env:ZP_CLI) { $env:ZP_CLI } else { "npx --yes zotero-pair" }

# ── Zotero profile ──

if ($env:ZP_PROFILE_DIR) {
    $ProfilePath = $env:ZP_PROFILE_DIR
} else {
    $ProfilesDir = "$env:APPDATA\Zotero\Zotero\Profiles"
    if (-not (Test-Path $ProfilesDir)) {
        Write-Fail "Zotero profile not found at $ProfilesDir. Is Zotero installed and started at least once? (or set ZP_PROFILE_DIR)"
    }
    $Profile = Get-ChildItem $ProfilesDir -Directory | Where-Object { $_.Name -match "\.default" } | Select-Object -First 1
    if (-not $Profile) { $Profile = Get-ChildItem $ProfilesDir -Directory | Select-Object -First 1 }
    if (-not $Profile) { Write-Fail "No Zotero profile found in $ProfilesDir" }
    $ProfilePath = $Profile.FullName
}
$ExtDir = Join-Path $ProfilePath "extensions"
New-Item -ItemType Directory -Path $ExtDir -Force | Out-Null
Write-Ok "Zotero profile: $(Split-Path $ProfilePath -Leaf)"

# ── Step 1: addon (install or update) ──

$XpiUrl = if ($env:ZP_XPI_URL) { $env:ZP_XPI_URL } else { "https://github.com/yuanjua/zotero-pair/releases/latest/download/zotero-pair.xpi" }
$Target = Join-Path $ExtDir "zotero-pair@zotero-pair.dev.xpi"
$TmpXpi = Join-Path $env:TEMP "zotero-pair.xpi"

Write-Info "Step 1/3: Zotero addon"
try {
    Invoke-WebRequest -Uri $XpiUrl -OutFile $TmpXpi -UseBasicParsing
    $existed = Test-Path $Target
    if ($existed -and ((Get-FileHash $TmpXpi).Hash -eq (Get-FileHash $Target).Hash)) {
        Write-Ok "Addon is up to date"
    } else {
        Copy-Item $TmpXpi $Target -Force
        if ($existed) { Write-Ok "Addon updated - restart Zotero to load the new version" }
        else { Write-Ok "Addon installed - restart Zotero to load it" }
    }
} catch {
    if (Test-Path $Target) { Write-Warn "Could not download the latest addon; keeping the installed one." }
    else {
        Write-Warn "Could not download the addon from $XpiUrl"
        Write-Host "    Manual install: download zotero-pair.xpi from https://github.com/yuanjua/zotero-pair/releases"
        Write-Host "    then Zotero > Tools > Add-ons > gear > Install Add-on From File..."
    }
}

# ── Step 2: RAG (extension + Python env + model + self-test) ──

Write-Info "Step 2/3: RAG semantic search"
if ($env:ZP_SKIP_RAG -eq "1") {
    Write-Warn "Skipped (ZP_SKIP_RAG=1). Enable later with: npx zotero-pair rag setup"
} else {
    $ragCmd = "$Cli rag setup"
    if ($env:ZP_MODEL) { $ragCmd += " --model $($env:ZP_MODEL)" }
    if ($env:ZP_NO_PYTHON -eq "1") { $ragCmd += " --no-python" }
    if (Invoke-Native $ragCmd) { Write-Ok "RAG is ready" }
    else { Write-Warn "RAG setup did not finish (see above). Everything else works; re-run just this step with: npx zotero-pair rag setup" }
}

# ── Step 3: agent skills ──

Write-Info "Step 3/3: Agent skills"
if ($env:ZP_SKIP_SKILLS -eq "1") {
    Write-Warn "Skipped (ZP_SKIP_SKILLS=1)."
} elseif (Invoke-Native "npx --yes skills add yuanjua/zotero-pair -g -y *> `$null") {
    Write-Ok "Skills installed for your agents"
} else {
    Write-Warn "Could not install the skills automatically. Run: npx skills add yuanjua/zotero-pair"
}

# ── Summary ──

Write-Host ""
Write-Host "Zotero Pair installed" -ForegroundColor Green
Write-Host ""
Write-Host "  Next steps:"
Write-Host "    1. Restart Zotero and open a PDF"
Write-Host "    2. Check everything:   npx zotero-pair doctor"
Write-Host ""
Write-Host "  Then tell your agent:"
Write-Host "    'Index this paper'        -> zotero-pair-note"
Write-Host "    'Index this collection'   -> zotero-pair-note-collection"
Write-Host "    'Search my papers for ...' -> zotero-pair-rag"
Write-Host ""
Write-Host "  Docs: https://yuanjua.github.io/zotero-pair/"
Write-Host ""
