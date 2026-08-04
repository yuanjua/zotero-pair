#!/usr/bin/env node
/**
 * Build the Zotero Pair addon into a .xpi file.
 * An .xpi is just a .zip with the addon files at root level.
 */
import { execSync } from "child_process";
import { mkdirSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const addonDir = resolve(root, "addon");
const distDir = resolve(root, "dist");

mkdirSync(distDir, { recursive: true });

const xpiPath = resolve(distDir, "zotero-pair.xpi");

if (existsSync(xpiPath)) {
  execSync(`rm "${xpiPath}"`);
}

execSync(`cd "${addonDir}" && zip -r "${xpiPath}" . -x ".*"`, {
  stdio: "inherit",
});

console.log(`Built: ${xpiPath}`);
