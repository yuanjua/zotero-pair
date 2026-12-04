/**
 * Tell the Zotero addon about the custom tabs in config.json (order, label, icon).
 *
 * The addon draws the reader toolbar buttons but never reads config.json itself, so the CLI pushes the list
 * whenever it changes it (`tab add/remove`) or is about to write notes. Best effort: Zotero may be closed, or
 * an older addon may not have `/tabs` — in both cases the buttons simply fall back to numbers/Title Case labels.
 */

import type { ZoteroPairClient } from "../sdk/index.js";
import { customTabsForAddon, loadConfig, type ZoteroPairConfig } from "../config.js";

export type TabsSyncStatus = "synced" | "unavailable";

export async function syncTabsToAddon(zp: ZoteroPairClient, cfg: ZoteroPairConfig = loadConfig()): Promise<TabsSyncStatus> {
  try {
    await zp.setTabs(customTabsForAddon(cfg));
    return "synced";
  } catch {
    return "unavailable";
  }
}
