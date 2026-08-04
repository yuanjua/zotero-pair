#!/usr/bin/env node
/**
 * Load Zotero Pair extension via Zotero's Run JavaScript dialog.
 * Useful for Zotero 9 beta where XPI install doesn't work.
 * Requires Zotero to be running and accessibility permissions for AppleScript.
 */
import { execSync } from "child_process";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const addonDir = resolve(root, "addon").replace(/ /g, "\\ ");

const jsCode = `Services.scriptloader.loadSubScript('file://${resolve(root, "addon/zotero-pair.js")}'); ZoteroPair.init({id: 'zotero-pair@zotero-pair.dev', version: '0.1.0', rootURI: 'file://${resolve(root, "addon")}/'});  'Zotero Pair loaded!'`;

const appleScript = `
tell application "Zotero" to activate
delay 0.5
tell application "System Events"
    tell process "Zotero"
        click menu item "Run JavaScript" of menu "Developer" of menu item "Developer" of menu "Tools" of menu bar 1
    end tell
end tell
delay 1
set the clipboard to ${JSON.stringify(jsCode)}
tell application "System Events"
    keystroke "a" using command down
    delay 0.1
    keystroke "v" using command down
    delay 0.3
    keystroke "r" using command down
end tell
delay 1
`;

console.log("Loading Zotero Pair via Run JavaScript...");
try {
  execSync(`osascript -e '${appleScript.replace(/'/g, "'\"'\"'")}'`, { stdio: "inherit" });
} catch {
  console.log("AppleScript execution failed. Trying manual approach...");
  console.log(`\nOpen Zotero → Tools → Developer → Run JavaScript, paste:\n`);
  console.log(jsCode);
}

try {
  const result = execSync("curl -s http://127.0.0.1:23119/zotero-pair/status").toString();
  console.log("\nStatus:", result.includes("connected") ? "SUCCESS" : "FAILED");
} catch {
  console.log("\nCould not verify. Check http://127.0.0.1:23119/zotero-pair/status");
}
