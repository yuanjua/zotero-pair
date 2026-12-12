#!/usr/bin/env node
/**
 * Developer tool: (re)install the freshly built Zotero Pair XPI into a RUNNING Zotero
 * through the Debug Bridge — restartless, using Zotero's real add-on lifecycle
 * (old `shutdown()` → new `startup()`), so timers, observers and endpoints are cleaned up properly.
 *
 * Usage:
 *   npm run dev:reload                      # build addon + install + verify
 *   node scripts/dev-reload.js --no-build   # install the existing dist/zotero-pair.xpi
 *   node scripts/dev-reload.js --xpi /abs/path/to/other.xpi
 *
 * Environment:
 *   ZOTERO_BRIDGE_TOKEN   Debug Bridge token (default: "dev")
 *   ZOTERO_BASE_URL       Zotero server (default: http://127.0.0.1:23119)
 *
 * Requires the Debug Bridge add-on and its token pref — see docs/guide/development.md.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);

const BASE = (process.env.ZOTERO_BASE_URL || "http://127.0.0.1:23119").replace(/\/+$/, "");
const TOKEN = process.env.ZOTERO_BRIDGE_TOKEN || "dev";
const ADDON_ID = "zotero-pair@zotero-pair.dev";
const XPI = resolve(opt("xpi") || resolve(root, "dist", "zotero-pair.xpi"));
const WAIT_MS = 20_000;

const log = (msg) => console.log(`[dev-reload] ${msg}`);
function fail(msg, hint) {
  console.error(`[dev-reload] ERROR: ${msg}`);
  if (hint) console.error(`              → ${hint}`);
  process.exit(1);
}

/** Run an async-function body inside Zotero via the Debug Bridge; `return` a JSON-serialisable value. */
async function bridge(script) {
  let res;
  try {
    res = await fetch(`${BASE}/debug-bridge/execute`, {
      method: "POST",
      headers: { "Content-Type": "text/plain", Authorization: `Bearer ${TOKEN}` },
      body: script,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    fail(`cannot reach Zotero at ${BASE} (${e.cause?.code || e.message})`, "Start Zotero first.");
  }
  const text = await res.text();
  if (res.status === 404) fail("Debug Bridge endpoint not found", "Install the Debug Bridge add-on (docs/guide/development.md → Debug Bridge).");
  if (res.status === 500 && text.includes("token not configured")) {
    fail("Debug Bridge token is not configured in Zotero", `In Tools → Developer → Run JavaScript run: Zotero.Prefs.set("debug-bridge.token", "${TOKEN}")`);
  }
  if (res.status === 401) fail(`Debug Bridge rejected the token (${text})`, "Make ZOTERO_BRIDGE_TOKEN match Zotero's extensions.zotero.debug-bridge.token.");
  if (!res.ok) fail(`Debug Bridge error ${res.status}: ${text}`);
  return JSON.parse(text);
}

// ESM in current Zotero, JSM in older ones.
const LOAD_AM = `
  let AM;
  try { AM = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs").AddonManager; }
  catch (_) { AM = ChromeUtils.import("resource://gre/modules/AddonManager.jsm").AddonManager; }`;

const ADDON_INFO = `${LOAD_AM}
  const a = await AM.getAddonByID(${JSON.stringify(ADDON_ID)});
  return {
    zotero: Zotero.version,
    installed: Boolean(a),
    version: a && a.version,
    active: a && a.isActive,
    updated: a && a.updateDate ? a.updateDate.getTime() : null,
    endpoints: Object.keys(Zotero.Server.Endpoints).filter((k) => k.startsWith("/zotero-pair/")).length,
  };`;

async function main() {
  if (!flag("no-build")) {
    log("building addon (esbuild bundle + XPI)...");
    execFileSync("node", [resolve(root, "scripts", "build-addon.js")], { cwd: root, stdio: "inherit" });
  }
  if (!existsSync(XPI)) fail(`XPI not found: ${XPI}`, "Run `npm run build:addon` first (or drop --no-build).");

  log(`connecting to ${BASE} (token from ${process.env.ZOTERO_BRIDGE_TOKEN ? "ZOTERO_BRIDGE_TOKEN" : "default 'dev'"})...`);
  const before = await bridge(ADDON_INFO);
  log(`Zotero ${before.zotero}; Zotero Pair before: ${before.installed ? `v${before.version}, active=${before.active}, ${before.endpoints} endpoints` : "not installed"}`);

  log(`installing ${XPI} ...`);
  // Not Zotero.DebugBridge.install(): it only acts on STATE_AVAILABLE, but local files are STATE_DOWNLOADED (silent no-op).
  const result = await bridge(`${LOAD_AM}
    const inst = await AM.getInstallForFile(Zotero.File.pathToFile(${JSON.stringify(XPI)}));
    if (inst.error) return { ok: false, reason: "cannot read XPI (AddonInstall.error=" + inst.error + ")" };
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("install timed out in Zotero")), 15000);
      inst.addListener({
        onInstallEnded() { clearTimeout(timer); resolve(); },
        onInstallFailed() { clearTimeout(timer); reject(new Error("install failed (error " + inst.error + ")")); },
        onInstallCancelled() { clearTimeout(timer); reject(new Error("install cancelled")); },
      });
      inst.install();
    });
    return { ok: true, version: inst.version };`);
  if (!result.ok) fail(`install rejected: ${result.reason}`);
  log(`Zotero accepted v${result.version}`);

  const start = Date.now();
  let after;
  while (Date.now() - start < WAIT_MS) {
    await new Promise((r) => setTimeout(r, 500));
    after = await bridge(ADDON_INFO).catch(() => null);
    const changed = after && after.installed && after.active && (after.updated !== before.updated || !before.installed);
    log(`  waiting for add-on restart... ${after ? `active=${after.active}, endpoints=${after.endpoints}, updated=${after.updated !== before.updated ? "yes" : "no"}` : "bridge busy"}`);
    if (changed && after.endpoints > 0) break;
    after = null;
  }
  if (!after) fail(`add-on did not (re)start within ${WAIT_MS / 1000}s`, "Check Tools → Plugins and Help → Debug Output Logging → View Output.");

  const res = await fetch(`${BASE}/zotero-pair/status`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) fail(`/zotero-pair/status returned HTTP ${res.status} after install`);
  const status = await res.json();
  log(`OK — Zotero Pair v${after.version} active, ${after.endpoints} endpoints. status: ${JSON.stringify(status).slice(0, 160)}`);
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
