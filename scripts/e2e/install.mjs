#!/usr/bin/env node
/**
 * Runs the real installer (install.sh, or install.ps1 on Windows) against a scratch Zotero profile, using the xpi and
 * the CLI tarball that `npm run build:all` / `npm pack` produce — exactly what a release ships. Search and skills are
 * skipped (the e2e run covers `rag setup`; the skills come from a network registry).
 *
 *   npm run build:all && node scripts/e2e/install.mjs
 *
 * Checks that the addon lands where Zotero looks for it AND will be enabled on first start (extensions.autoDisableScopes),
 * that `zp` runs from the global prefix, and that running the installer again changes nothing.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const windows = process.platform === "win32";
const xpi = join(root, "dist", "zotero-pair.xpi");
if (!existsSync(xpi)) throw new Error("dist/zotero-pair.xpi is missing — run `npm run build:all` first");

const work = mkdtempSync(join(tmpdir(), "zp-install-"));
const profile = join(work, "profile");
const prefix = join(work, "npm");
mkdirSync(profile, { recursive: true });
const log = (msg) => console.log(`[install-smoke] ${msg}`);

try {
  log("packing the CLI");
  execFileSync("npm", ["pack", "--silent", "--pack-destination", work], { cwd: root, stdio: ["ignore", "ignore", "inherit"], shell: windows });
  const tarball = join(work, readdirSync(work).find((name) => name.endsWith(".tgz")));

  const env = {
    ...process.env,
    HOME: work,
    NPM_CONFIG_PREFIX: prefix,
    ZP_PROFILE_DIR: profile,
    ZP_XPI_URL: windows ? xpi : pathToFileURL(xpi).href,
    ZP_CLI_PKG: tarball,
    ZP_SKIP_RAG: "1",
    ZP_SKIP_SKILLS: "1",
  };
  const install = (extraEnv = {}) =>
    windows
      ? execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(root, "scripts", "install.ps1")], { env: { ...env, ...extraEnv }, encoding: "utf8" })
      : execFileSync("bash", [join(root, "scripts", "install.sh")], { env: { ...env, ...extraEnv }, encoding: "utf8" });

  const check = (condition, message, output = "") => { if (!condition) throw new Error(output ? `${message}\n--- installer output ---\n${output}` : message); };
  const installedXpi = join(profile, "extensions", "zotero-pair@zotero-pair.dev.xpi");
  const scopePrefs = () => (readFileSync(join(profile, "user.js"), "utf8").match(/extensions\.autoDisableScopes/g) ?? []).length;

  log("first install");
  console.log(install());
  check(readFileSync(installedXpi).equals(readFileSync(xpi)), "the installed xpi differs from dist/zotero-pair.xpi");
  check(/user_pref\("extensions\.autoDisableScopes", 14\)/.test(readFileSync(join(profile, "user.js"), "utf8")), "user.js does not enable the profile scope — Zotero would leave the addon disabled");
  const zp = windows ? join(prefix, "zp.cmd") : join(prefix, "bin", "zp");
  check(existsSync(zp), `${zp} was not installed`);
  const help = execFileSync(zp, ["--help"], { env, encoding: "utf8", shell: windows });
  check(/ping/.test(help) && /rag/.test(help), "zp --help does not list its commands");

  log("second install (the addon step must be a no-op; the CLI is not reinstalled, to keep this quick)");
  const again = install({ ZP_CLI: zp });
  check(/up to date/.test(again), "re-running the installer did not report the addon as up to date", again);
  check(scopePrefs() === 1, "re-running the installer duplicated the autoDisableScopes line");
  log("ok");
} finally {
  rmSync(work, { recursive: true, force: true });
}
