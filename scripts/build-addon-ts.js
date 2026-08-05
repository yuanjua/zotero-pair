#!/usr/bin/env node
import * as esbuild from "esbuild";
import { execSync } from "child_process";
import { mkdirSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const distDir = resolve(root, "dist");

mkdirSync(distDir, { recursive: true });

// Bundle TS addon → single JS file
await esbuild.build({
  entryPoints: [resolve(root, "src/addon/index.ts")],
  bundle: true,
  format: "iife",
  globalName: "ZoteroPair",
  outfile: resolve(root, "addon/zotero-pair.js"),
  target: "es2022",
  footer: {
    // esbuild wraps in IIFE returning an object with a `default` key.
    // Zotero's bootstrap.js expects a bare `ZoteroPair` global.
    js: "var ZoteroPair = ZoteroPair.default;",
  },
  logLevel: "info",
});

// Package into .xpi
const addonDir = resolve(root, "addon");
const xpiPath = resolve(distDir, "zotero-pair.xpi");
if (existsSync(xpiPath)) execSync(`rm "${xpiPath}"`);
execSync(`cd "${addonDir}" && zip -r "${xpiPath}" . -x ".*"`, { stdio: "inherit" });
console.log(`Built: ${xpiPath}`);
