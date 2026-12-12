#!/usr/bin/env node
/**
 * zp / zotero-pair CLI entry point.
 * Implementation lives in ./cli/ (registry, commands, markdown validator, output).
 */

import { runCli } from "./cli/index.js";

runCli(process.argv.slice(2));
