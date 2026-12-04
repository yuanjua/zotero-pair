#!/usr/bin/env node
/**
 * Download and unpack Zotero for the end-to-end tests (CI and local) — never touches a real Zotero installation.
 *
 *   node scripts/e2e/install-zotero.mjs [--channel release|beta] [--dest DIR]
 *
 * The last stdout line is the path of the Zotero executable; under GitHub Actions it is also exported as ZOTERO_BIN.
 *
 *   Linux    tar.xz → <dest>/Zotero_linux-<arch>/zotero              (needs a display: run under xvfb-run)
 *   macOS    dmg    → <dest>/Zotero.app/Contents/MacOS/zotero
 *   Windows  the installer is a 7-Zip self-extractor around Mozilla's setup.exe; its payload is unpacked with 7z
 *            (no installer run, no registry/Start-menu changes). If 7z is missing, the silent installer (/S) is used.
 *
 * Downloads are cached in $ZP_E2E_CACHE (default <tmpdir>/zp-e2e-dl), so repeated local runs don't download ~110 MB again.
 */
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { arch, platform, tmpdir } from "node:os";
import { basename, join } from "node:path";

const argv = process.argv.slice(2);
const opt = (name, dflt) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : dflt; };
const CHANNEL = opt("channel", "release");
const DEST = opt("dest", join(tmpdir(), "zp-e2e-zotero"));
const CACHE = process.env.ZP_E2E_CACHE || join(tmpdir(), "zp-e2e-dl");
const log = (m) => console.error(`[install-zotero] ${m}`);
const die = (m) => { console.error(`[install-zotero] ERROR: ${m}`); process.exit(1); };

function platformKey() {
  const p = platform(), a = arch();
  if (p === "linux" && a === "x64") return "linux-x86_64";
  if (p === "linux" && a === "arm64") return "linux-arm64";
  if (p === "darwin") return "mac"; // universal dmg
  if (p === "win32" && a === "x64") return "win-x64";
  return die(`no Zotero download for ${p}/${a}`);
}

/** Final download URL (the zotero.org endpoint redirects to download.zotero.org/client/<channel>/<version>/<file>). */
async function resolveUrl(key) {
  const entry = `https://www.zotero.org/download/client/dl?channel=${CHANNEL}&platform=${key}`;
  const res = await fetch(entry, { method: "HEAD", redirect: "manual" });
  const loc = res.headers.get("location");
  if (!loc) die(`${entry} did not redirect (HTTP ${res.status})`);
  return loc;
}

function run(cmd, args, o = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...o });
  if (r.error || r.status !== 0) die(`${cmd} ${args.join(" ")} failed (${r.error?.message ?? `exit ${r.status}`})\n${r.stderr ?? ""}${r.stdout ?? ""}`);
  return r;
}

/** curl (present on Linux, macOS and Windows 10+) with retries; logs the size every 10 s so long downloads aren't silent. */
function download(url, file) {
  mkdirSync(CACHE, { recursive: true });
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn("curl", ["-fsSL", "--retry", "3", "--retry-delay", "5", "--connect-timeout", "30", "-o", file, url], { stdio: "inherit" });
    const tick = setInterval(() => {
      const mb = existsSync(file) ? statSync(file).size / 1048576 : 0;
      log(`downloading ${basename(url)} … ${mb.toFixed(0)} MB, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    }, 10_000);
    child.on("exit", (code) => { clearInterval(tick); code === 0 ? resolve() : die(`curl exited ${code} for ${url}`); });
  });
}

function findFile(root, name, depth = 4) {
  if (depth < 0 || !existsSync(root)) return null;
  for (const e of readdirSync(root, { withFileTypes: true })) {
    const p = join(root, e.name);
    if (e.isFile() && e.name.toLowerCase() === name) return p;
  }
  for (const e of readdirSync(root, { withFileTypes: true })) {
    if (e.isDirectory()) { const hit = findFile(join(root, e.name), name, depth - 1); if (hit) return hit; }
  }
  return null;
}

function sevenZip() {
  for (const c of ["7z", "7zz", "C:\\Program Files\\7-Zip\\7z.exe", "C:\\Program Files (x86)\\7-Zip\\7z.exe"]) {
    if (spawnSync(c, ["i"], { stdio: "ignore" }).status === 0) return c;
  }
  return null;
}

const key = platformKey();
const url = await resolveUrl(key);
const file = join(CACHE, basename(url));
if (existsSync(file) && statSync(file).size > 50e6) log(`using cached ${file}`);
else { log(`downloading ${url}`); rmSync(file, { force: true }); await download(url, file); }
log(`Zotero ${CHANNEL}: ${basename(url)} (${(statSync(file).size / 1048576).toFixed(0)} MB)`);

rmSync(DEST, { recursive: true, force: true });
mkdirSync(DEST, { recursive: true });
let bin;

if (platform() === "linux") {
  run("tar", ["-xJf", file, "-C", DEST]);
  bin = findFile(DEST, "zotero");
} else if (platform() === "darwin") {
  const mnt = join(DEST, "mnt");
  mkdirSync(mnt, { recursive: true });
  run("hdiutil", ["attach", "-nobrowse", "-readonly", "-noverify", "-mountpoint", mnt, file]);
  try {
    run("ditto", [join(mnt, "Zotero.app"), join(DEST, "Zotero.app")]); // ditto keeps the code signature intact
  } finally {
    spawnSync("hdiutil", ["detach", mnt, "-force"], { stdio: "ignore" });
  }
  bin = join(DEST, "Zotero.app", "Contents", "MacOS", "zotero");
} else {
  const installed = () => {
    for (const dir of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs")]) {
      if (dir && existsSync(join(dir, "Zotero", "zotero.exe"))) return join(dir, "Zotero", "zotero.exe");
    }
    return null;
  };
  const silentInstall = (exe) => { log(`running ${basename(exe)} silently (/S)`); spawnSync(exe, ["/S"], { stdio: "inherit" }); return installed(); };
  const sz = sevenZip();
  if (sz) {
    log(`unpacking the installer payload with ${sz}`);
    run(sz, ["x", file, `-o${DEST}`, "-y"]);
    bin = findFile(DEST, "zotero.exe");
    if (!bin) { // an unexpected payload layout: let Mozilla's own setup.exe do the work
      const setup = findFile(DEST, "setup.exe");
      if (setup) bin = silentInstall(setup);
    }
  } else {
    bin = silentInstall(file);
  }
}

if (!bin || !existsSync(bin)) die(`could not find the Zotero executable under ${DEST}`);
log(`ready: ${bin}`);
if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `ZOTERO_BIN=${bin}\n`);
console.log(bin);
