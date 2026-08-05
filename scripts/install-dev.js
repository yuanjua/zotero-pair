#!/usr/bin/env node
/**
 * Install the Zotero Pair addon.
 *
 * Usage:
 *   node scripts/install-dev.js        Build XPI and open in Zotero for install
 *   node scripts/install-dev.js --link Create a dev proxy file for hot-reload
 */
import { execSync } from "child_process";
import { writeFileSync, mkdirSync, existsSync, readdirSync } from "fs";
import { resolve, join, dirname } from "path";
import { homedir } from "os";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const addonDir = resolve(root, "addon");
const addonId = "zotero-pair@zotero-pair.dev";

const profilesDir = join(
  homedir(), "Library", "Application Support", "Zotero", "Profiles"
);
const profiles = existsSync(profilesDir)
  ? readdirSync(profilesDir).filter((d) => d.endsWith(".default"))
  : [];
const profileDir = profiles.length ? join(profilesDir, profiles[0]) : null;

const link = process.argv.includes("--link");

if (link && profileDir) {
  const extensionsDir = join(profileDir, "extensions");
  mkdirSync(extensionsDir, { recursive: true });
  const proxyFile = join(extensionsDir, addonId);
  writeFileSync(proxyFile, addonDir);
  console.log(`Dev proxy: ${proxyFile} -> ${addonDir}`);
  console.log("Restart Zotero with: /Applications/Zotero.app/Contents/MacOS/zotero -purgecaches");
} else {
  console.log("Building XPI...");
  execSync("node scripts/build-addon.js", { cwd: root, stdio: "inherit" });
  const xpiPath = resolve(root, "dist", "zotero-pair.xpi");

  console.log(`\nTo install Zotero Pair:\n`);
  console.log(`  1. Open Zotero`);
  console.log(`  2. Go to Tools → Plugins (or Add-ons)`);
  console.log(`  3. Click the gear icon → "Install Plugin From File…"`);
  console.log(`  4. Select: ${xpiPath}`);
  console.log(`  5. Click "Install"`);
  console.log(`\nOr run:\n  open "${xpiPath}"\n`);

  try {
    execSync(`open "${xpiPath}"`, { stdio: "inherit" });
    console.log("Opening XPI in Zotero... Click 'Install' in the dialog.");
  } catch {
    console.log("Could not open XPI automatically. Please install manually.");
  }
}
