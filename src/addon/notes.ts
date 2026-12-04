/**
 * How Zotero Pair notes are recognised. Pure functions with no Zotero or Node dependencies, so the add-on
 * and the CLI's offline reader share one definition.
 *
 * A note belongs to Zotero Pair when it carries one of its tags: a tab tag (`ZP-Catalogue`,
 * `ZP-SemanticIndex`, `ZP-Tab:<id>`) or the default tag every generated note gets. Titles are free text.
 */

export const DEFAULT_NOTE_TAG = "Agent-Summary";

export function isZpNote(tags: readonly string[]): boolean {
  return tags.some((t) => t === DEFAULT_NOTE_TAG || t === "ZP-Catalogue" || t === "ZP-SemanticIndex" || t.startsWith("ZP-Tab:"));
}

/**
 * A note's title without its version suffix, which is how versions of one note are grouped:
 * "Semantic Index v2" → "Semantic Index". Notes written by early releases had a "[ZP-Index] " title
 * prefix; it is dropped too, so a new version continues the numbering of an old note.
 */
export function baseTitleOf(title: string): string {
  return title.replace(/ v\d+$/, "").replace(/^\[ZP-Index\]\s*/, "");
}
