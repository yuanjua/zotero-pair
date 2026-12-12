# Zotero Pair installer for Windows (macOS/Linux: scripts/install.sh).
#
#   1. Addon    zotero-pair.xpi into the Zotero profile; enabled on the next start (installs or updates)
#   2. CLI      `zp` and `zotero-pair` on your PATH, from the release tarball (no npm registry involved)
#   3. Search   `npx zotero-pair rag setup`: sqlite-vector, pymupdf4llm in a private Python env, embedding model, self-test
#   4. Skills   `npx skills add`, for every agent on this machine
#
# Every step is idempotent, so re-running is also how you update. Usage:
#   irm https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.ps1 | iex
#
# Options (environment variables, set before running):
#   $env:ZP_SKIP_RAG=1      skip step 3 (no semantic search; the addon and CLI work without it)
#   $env:ZP_NO_PYTHON=1     step 3 without the Python environment
#   $env:ZP_MODEL=<id>      embedding model (default: hotchpotch/bekko-embedding-v1-a8m)
#   $env:ZP_SKIP_SKILLS=1   skip step 4
#   $env:ZP_PROFILE_DIR=…   Zotero profile directory (default: auto-detected)
#   $env:ZP_XPI_URL=…       addon URL (default: latest GitHub release; a local path works)
#   $env:ZP_CLI_PKG=…       what `npm install -g` installs in step 2 (default: latest GitHub release tarball; a path works)
#   $env:ZP_CLI=…           command that runs an already-installed CLI; skips step 2 (used to test an unreleased build)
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

# SHA-256 through .NET: Get-FileHash is autoloaded from PSModulePath, which is empty or foreign in some shells
# (for example Windows PowerShell started from PowerShell 7).
function Get-Sha([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    try { return [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($stream)) } finally { $stream.Dispose() }
}

# ── Prerequisites ──

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Fail "Node.js 18+ is required. Install it from https://nodejs.org"
}
$nodeMajor = [int]((node -v) -replace "^v", "" -split "\.")[0]
if ($nodeMajor -lt 18) { Write-Fail "Node.js 18+ is required (you have $(node -v))." }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { Write-Fail "npm is required (it ships with Node.js)." }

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
$TmpXpi = Join-Path ([IO.Path]::GetTempPath()) "zotero-pair-$PID.xpi"

Write-Info "Step 1/4: Zotero addon"
try {
    if (Test-Path $XpiUrl) { Copy-Item $XpiUrl $TmpXpi -Force }
    else { Invoke-WebRequest -Uri $XpiUrl -OutFile $TmpXpi -UseBasicParsing }
    $existed = Test-Path $Target
    if ($existed -and ((Get-Sha $TmpXpi) -eq (Get-Sha $Target))) {
        Write-Ok "Addon is up to date"
    } else {
        Copy-Item $TmpXpi $Target -Force
        if ($existed) { Write-Ok "Addon updated - restart Zotero to load the new version" }
        else { Write-Ok "Addon installed - restart Zotero to load it" }
    }
    # Zotero ships extensions.autoDisableScopes=15, which leaves an add-on that did not come through its own Plugins
    # window disabled ("foreign install") until someone approves it by hand. 14 is the same minus the profile scope.
    $UserJs = Join-Path $ProfilePath "user.js"
    if (-not ((Test-Path $UserJs) -and ([IO.File]::ReadAllText($UserJs) -match "extensions\.autoDisableScopes"))) {
        Add-Content -Path $UserJs -Value "`nuser_pref(`"extensions.autoDisableScopes`", 14); // Zotero Pair: enable the add-on placed in this profile"
    }
} catch {
    if (Test-Path $Target) { Write-Warn "Could not fetch the latest addon ($($_.Exception.Message)); keeping the installed one." }
    else {
        Write-Warn "Could not get the addon from $XpiUrl ($($_.Exception.Message))"
        Write-Host "    Manual install: download zotero-pair.xpi from https://github.com/yuanjua/zotero-pair/releases"
        Write-Host "    then Zotero > Tools > Plugins > gear > Install Plugin From File..."
    }
}
Remove-Item $TmpXpi -Force -ErrorAction SilentlyContinue

# ── Step 2: CLI ──

$CliPkg = if ($env:ZP_CLI_PKG) { $env:ZP_CLI_PKG } else { "https://github.com/yuanjua/zotero-pair/releases/latest/download/zotero-pair.tgz" }
$Cli = $env:ZP_CLI

Write-Info "Step 2/4: Command-line tool"
if ($Cli) {
    Write-Ok "Using ZP_CLI ($Cli)"
} elseif (Invoke-Native "npm install -g `"$CliPkg`" 2>&1 | Out-Null") {
    $Bin = (npm prefix -g)
    $Cli = "& `"$Bin\zp.cmd`""
    Write-Ok "Installed zp and zotero-pair in $Bin"
} else {
    Write-Warn "Could not install the CLI from $CliPkg. Search setup is skipped; retry: npm install -g $CliPkg"
}

# ── Step 3: RAG (extension + Python env + model + self-test) ──

Write-Info "Step 3/4: RAG semantic search"
if ($env:ZP_SKIP_RAG -eq "1") {
    Write-Warn "Skipped (ZP_SKIP_RAG=1). Enable later with: npx zotero-pair rag setup"
} elseif (-not $Cli) {
    Write-Warn "Skipped (no CLI). Enable later with: npx zotero-pair rag setup"
} else {
    $ragCmd = "$Cli rag setup"
    if ($env:ZP_MODEL) { $ragCmd += " --model $($env:ZP_MODEL)" }
    if ($env:ZP_NO_PYTHON -eq "1") { $ragCmd += " --no-python" }
    if (Invoke-Native $ragCmd) { Write-Ok "RAG is ready" }
    else { Write-Warn "RAG setup did not finish (see above). Everything else works; re-run just this step with: npx zotero-pair rag setup" }
}

# ── Step 4: agent skills ──

Write-Info "Step 4/4: Agent skills"
if ($env:ZP_SKIP_SKILLS -eq "1") {
    Write-Warn "Skipped (ZP_SKIP_SKILLS=1)."
} elseif (Invoke-Native "npx --yes skills add yuanjua/zotero-pair -g -y *> `$null") {
    Write-Ok "Skills installed for your agents"
} else {
    Write-Warn "Could not install the skills automatically. Run: npx skills add yuanjua/zotero-pair"
}

# ── Summary ──

Write-Host ""
Write-Host "Zotero Pair installed." -ForegroundColor Green -NoNewline; Write-Host " Next:"
Write-Host "  1. Restart Zotero and open a PDF"
Write-Host "  2. Check everything:  npx zotero-pair doctor"
Write-Host ""
Write-Host "  Docs: https://yuanjua.github.io/zotero-pair/"
