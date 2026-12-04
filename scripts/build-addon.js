#!/usr/bin/env node
/**
 * Build the Zotero Pair addon: bundle src/addon (TS) → addon/zotero-pair.js,
 * then zip addon/ into dist/zotero-pair.xpi (an .xpi is a .zip with files at root).
 * Packing is done in Node (scripts/lib/zip.js) so the build works on Windows, macOS and Linux alike.
 */
import * as esbuild from "esbuild";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { zipDirectory } from "./lib/zip.js";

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
rmSync(xpiPath, { force: true });
const xpi = zipDirectory(addonDir);
writeFileSync(xpiPath, xpi);
console.log(`Built: ${xpiPath} (${xpi.length} bytes)`);
