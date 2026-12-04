/**
 * Configuration loader for Zotero Pair. The active file is resolved by resolveConfigPath():
 * ZP_CONFIG_PATH → ./.zotero-pair.json → <ZPDB_DIR>/config.json (default ~/.zpdb/config.json).
 *
 * Keeps the two built-in tabs (`catalogue`, `semantic_index`) as defaults,
 * while letting users or agents freely define custom note tabs (e.g. `experiments`,
 * `critique`, `code`, `protocol`) with independent RAG indexing settings.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ZPDB_DIR } from "./rag/constants.js";

export interface TabRagConfig {
  /** Whether notes in this tab are indexed into RAG (default: true). */
  enabled?: boolean;
}

export interface TabConfig {
  /** Canonical lowercase identifier used in CLI (`--tab`) and RAG `source_type`. */
  id: string;
  /** Human-readable display name shown in Zotero UI and CLI. */
  label: string;
  /** Zotero tag attached to notes in this tab (e.g. "ZP-Catalogue" or "ZP-Tab:experiments"). */
  tag: string;
  /** Default note title prefix/template (e.g. "[ZP-Index] Experiments"). */
  titleTemplate: string;
  /** Optional guidance for agents describing what belongs in this tab. */
  description?: string;
  /**
   * What the reader toolbar button shows: an emoji or a 1–3 character label. Without one, custom tabs are
   * numbered 1, 2, 3 … in the order they appear in `tabs` (the built-in tabs have fixed icons).
   */
  icon?: string;
  /** Per-tab RAG configuration. */
  rag?: TabRagConfig;
}

export interface ZoteroPairConfig {
  version: number;
  notePrefix: string;
  defaultTag: string;
  tabs: TabConfig[];
}

export const DEFAULT_CONFIG_PATH = join(ZPDB_DIR, "config.json");

export const DEFAULT_TABS: TabConfig[] = [
  {
    id: "catalogue",
    label: "Catalogue",
    tag: "ZP-Catalogue",
    titleTemplate: "[ZP-Index] Catalogue",
    description: "Hyperlinked map of all sections, figures, tables, equations, and algorithms.",
    rag: { enabled: true },
  },
  {
    id: "semantic_index",
    label: "Semantic Index",
    tag: "ZP-SemanticIndex",
    titleTemplate: "[ZP-Index] Semantic Index",
    description: "Cornell-format synthesis with cue questions, mechanisms, evidence, and insights.",
    rag: { enabled: true },
  },
];

export const DEFAULT_CONFIG: ZoteroPairConfig = {
  version: 1,
  notePrefix: "[ZP-Index]",
  defaultTag: "Agent-Summary",
  tabs: DEFAULT_TABS,
};

/** Resolve active config file path (override → ZP_CONFIG_PATH → ./.zotero-pair.json → ~/.zpdb/config.json). */
export function resolveConfigPath(override?: string): string {
  if (override) return override;
  if (process.env.ZP_CONFIG_PATH) return process.env.ZP_CONFIG_PATH;
  const projectLocal = join(process.cwd(), ".zotero-pair.json");
  if (existsSync(projectLocal)) return projectLocal;
  return DEFAULT_CONFIG_PATH;
}

/** Normalize a tab ID to lowercase slug (alphanumeric + underscore/hyphen). */
export function normalizeTabId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^zp-tab:/i, "")
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** Longest allowed `icon` (in characters, so one emoji or up to three letters/digits). */
export const MAX_ICON_CHARS = 3;

/** Lenient: ignores anything that is not a short non-empty string (used when reading a hand-edited file). */
function cleanIcon(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim();
  return v && [...v].length <= MAX_ICON_CHARS ? v : undefined;
}

/** Strict: for `tab add --icon`. Returns undefined to clear the icon (`none`, `number` or empty → numbered). */
export function normalizeIcon(raw: string): string | undefined {
  const v = raw.trim();
  if (!v || /^(none|number|default)$/i.test(v)) return undefined;
  if ([...v].length > MAX_ICON_CHARS) {
    throw new Error(`Icon "${v}" is too long: use one emoji or at most ${MAX_ICON_CHARS} characters (or "none" for a numbered button).`);
  }
  return v;
}

/** The custom tabs as the addon needs them for the reader toolbar: config order, built-ins excluded. */
export function customTabsForAddon(cfg: ZoteroPairConfig): Array<{ id: string; label: string; icon?: string }> {
  return cfg.tabs
    .filter((t) => t.id !== "catalogue" && t.id !== "semantic_index")
    .map((t) => ({ id: t.id, label: t.label, ...(t.icon ? { icon: t.icon } : {}) }));
}

/** Load merged config (defaults + user/project overrides). Always includes default tabs unless explicitly overridden. */
export function loadConfig(configPath?: string): ZoteroPairConfig {
  const path = resolveConfigPath(configPath);
  if (!existsSync(path)) {
    return {
      ...DEFAULT_CONFIG,
      tabs: DEFAULT_TABS.map((t) => ({ ...t, rag: { ...t.rag } })),
    };
  }

  try {
    const raw = JSON.parse(readFileSync(path, "utf-8")) as Partial<ZoteroPairConfig>;
    const tabMap = new Map<string, TabConfig>();
    for (const dt of DEFAULT_TABS) {
      tabMap.set(dt.id, { ...dt, rag: { ...dt.rag } });
    }
    if (Array.isArray(raw.tabs)) {
      for (const t of raw.tabs) {
        if (!t || !t.id) continue;
        const id = normalizeTabId(t.id);
        if (!id) continue;
        const prev = tabMap.get(id);
        tabMap.set(id, {
          id,
          label: t.label || prev?.label || titleCase(id),
          tag: t.tag || prev?.tag || `ZP-Tab:${id}`,
          titleTemplate: t.titleTemplate || prev?.titleTemplate || `${raw.notePrefix || "[ZP-Index]"} ${t.label || titleCase(id)}`,
          description: t.description ?? prev?.description,
          icon: cleanIcon(t.icon) ?? prev?.icon,
          rag: {
            enabled: t.rag?.enabled ?? prev?.rag?.enabled ?? true,
          },
        });
      }
    }
    return {
      version: raw.version ?? 1,
      notePrefix: raw.notePrefix || DEFAULT_CONFIG.notePrefix,
      defaultTag: raw.defaultTag || DEFAULT_CONFIG.defaultTag,
      tabs: Array.from(tabMap.values()),
    };
  } catch {
    return {
      ...DEFAULT_CONFIG,
      tabs: DEFAULT_TABS.map((t) => ({ ...t, rag: { ...t.rag } })),
    };
  }
}

/** Read the raw JSON object of the active config file ({} when missing or unreadable). */
export function readRawConfig(configPath?: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(readFileSync(resolveConfigPath(configPath), "utf-8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Merge `patch` into the active config file, preserving every other key (so `zp tab add` keeps the
 * embedding `model`, and `zp rag set-model` keeps the tabs). Returns the path written.
 */
export function patchConfig(patch: Record<string, unknown>, configPath?: string): string {
  const path = resolveConfigPath(configPath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ ...readRawConfig(path), ...patch }, null, 2) + "\n");
  return path;
}

/** Persist the tab/prefix settings (other keys such as `model` are preserved). */
export function saveConfig(config: ZoteroPairConfig, configPath?: string): string {
  return patchConfig({ ...config }, configPath);
}

/**
 * Add a custom tab to config.json, or update an existing one. Anything not given is kept as it was, so
 * `addTab({ id: "experiments", icon: "🧪" })` changes only the icon.
 */
export function addTab(
  input: {
    id: string;
    label?: string;
    tag?: string;
    titleTemplate?: string;
    description?: string;
    /** Emoji / short label; "none" clears it (the button is numbered again). */
    icon?: string;
    ragEnabled?: boolean;
  },
  configPath?: string,
): { tab: TabConfig; configPath: string; created: boolean } {
  const id = normalizeTabId(input.id);
  if (!id) throw new Error(`Invalid tab id: "${input.id}"`);
  const icon = input.icon !== undefined ? normalizeIcon(input.icon) : undefined;

  const cfg = loadConfig(configPath);
  const idx = cfg.tabs.findIndex((t) => t.id === id);
  const prev = idx >= 0 ? cfg.tabs[idx] : undefined;
  const label = input.label?.trim() || prev?.label || titleCase(id);
  const tab: TabConfig = {
    id,
    label,
    tag: input.tag?.trim() || prev?.tag || (id === "catalogue" ? "ZP-Catalogue" : id === "semantic_index" ? "ZP-SemanticIndex" : `ZP-Tab:${id}`),
    titleTemplate: input.titleTemplate?.trim() || (input.label?.trim() ? `${cfg.notePrefix} ${label}` : prev?.titleTemplate) || `${cfg.notePrefix} ${label}`,
    description: input.description ?? prev?.description,
    icon: input.icon !== undefined ? icon : prev?.icon,
    rag: { enabled: input.ragEnabled ?? prev?.rag?.enabled ?? true },
  };

  if (idx >= 0) cfg.tabs[idx] = tab;
  else cfg.tabs.push(tab);

  const savedPath = saveConfig(cfg, configPath);
  return { tab, configPath: savedPath, created: idx < 0 };
}

/** Remove a custom tab from config.json (built-in defaults cannot be removed). */
export function removeTab(rawId: string, configPath?: string): { removed: boolean; id: string; configPath: string } {
  const id = normalizeTabId(rawId);
  if (id === "catalogue" || id === "semantic_index") {
    throw new Error(`Cannot remove built-in default tab "${id}".`);
  }
  const cfg = loadConfig(configPath);
  const before = cfg.tabs.length;
  cfg.tabs = cfg.tabs.filter((t) => t.id !== id);
  const savedPath = saveConfig(cfg, configPath);
  return { removed: cfg.tabs.length < before, id, configPath: savedPath };
}

/** Resolve a tab config by id or tag. If not in config, synthesizes an ad-hoc ZP-Tab:<id> config. */
export function resolveTab(idOrTag: string, cfg?: ZoteroPairConfig): TabConfig {
  const config = cfg ?? loadConfig();
  const norm = normalizeTabId(idOrTag);
  const found = config.tabs.find(
    (t) => t.id === norm || t.tag.toLowerCase() === idOrTag.toLowerCase(),
  );
  if (found) return found;

  const label = titleCase(norm);
  return {
    id: norm,
    label,
    tag: `ZP-Tab:${norm}`,
    titleTemplate: `${config.notePrefix} ${label}`,
    rag: { enabled: true },
  };
}

/** Infer canonical tab id from a Zotero note's title and tags. */
export function inferTabFromNote(
  title: string,
  tags: string[] = [],
  cfg?: ZoteroPairConfig,
): string {
  const config = cfg ?? loadConfig();

  // 1. Explicit ZP-Tab:<id> tag takes highest priority
  for (const tag of tags) {
    if (tag.toLowerCase().startsWith("zp-tab:")) {
      const id = normalizeTabId(tag);
      if (id) return id;
    }
  }

  // 2. Match configured tab tags (including ZP-Catalogue / ZP-SemanticIndex)
  for (const tab of config.tabs) {
    if (tags.includes(tab.tag)) return tab.id;
  }

  // 3. Fallback: title heuristics (label match, then "catalogue")
  const lowerTitle = title.toLowerCase();
  for (const tab of config.tabs) {
    if (lowerTitle.includes(tab.label.toLowerCase())) return tab.id;
  }
  if (lowerTitle.includes("catalogue")) return "catalogue";
  return "semantic_index";
}

function titleCase(slug: string): string {
  return slug
    .split(/[_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
