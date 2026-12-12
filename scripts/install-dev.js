#!/usr/bin/env node
/**
 * Install your working tree into Zotero.
 *
 *   node scripts/install-dev.js         build the xpi and run the real installer with it (no CLI, search or skills)
 *   node scripts/install-dev.js --link  point Zotero at ./addon, so a restart loads your latest edits
 *
 * Either way restart Zotero afterwards. For a loop without restarts, see "Reload into a running Zotero" in the
 * development guide (npm run dev:reload).
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const windows = process.platform === "win32";
const addonId = "zotero-pair@zotero-pair.dev";

execFileSync("node", ["scripts/build-addon.js"], { cwd: root, stdio: "inherit" });
const xpi = join(root, "dist", "zotero-pair.xpi");

if (process.argv.includes("--link")) {
  const profilesDir = process.platform === "darwin"
    ? join(homedir(), "Library", "Application Support", "Zotero", "Profiles")
    : windows ? join(process.env.APPDATA ?? "", "Zotero", "Zotero", "Profiles") : join(homedir(), ".zotero", "zotero");
  const profile = existsSync(profilesDir) ? readdirSync(profilesDir).find((name) => name.includes(".default")) : undefined;
  if (!profile) throw new Error(`No Zotero profile in ${profilesDir} — start Zotero once first`);
  const profileDir = join(profilesDir, profile);
  mkdirSync(join(profileDir, "extensions"), { recursive: true });
  writeFileSync(join(profileDir, "extensions", addonId), join(root, "addon"));
  // Zotero leaves an add-on that was not installed from its Plugins window disabled unless the profile scope is exempt.
  const userJs = join(profileDir, "user.js");
  if (!existsSync(userJs) || !readFileSync(userJs, "utf8").includes("extensions.autoDisableScopes")) {
    appendFileSync(userJs, '\nuser_pref("extensions.autoDisableScopes", 14);\n');
  }
  console.log(`Linked ${join(root, "addon")} into ${profileDir}\nRestart Zotero with: zotero -purgecaches`);
} else {
  const env = {
    ...process.env,
    ZP_XPI_URL: windows ? xpi : pathToFileURL(xpi).href,
    ZP_CLI: `node ${join(root, "dist", "cli.js")}`, // skips installing the released CLI; `npm run build` makes this one
    ZP_SKIP_RAG: "1",
    ZP_SKIP_SKILLS: "1",
  };
  if (windows) execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(root, "scripts", "install.ps1")], { env, stdio: "inherit" });
  else execFileSync("bash", [join(root, "scripts", "install.sh")], { env, stdio: "inherit" });
}
