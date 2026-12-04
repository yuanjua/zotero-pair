/**
 * Keyword-search text preparation for FTS5.
 *
 * FTS5's `unicode61` tokenizer treats a whole run of Chinese/Japanese characters as ONE token, so a query for a
 * phrase never matches a longer sentence containing it. Like Lucene's CJK analyzer, we therefore index (and query)
 * overlapping character bigrams for han/kana runs: "注意力机制" → "注意 意力 力机 机制". Korean is space-delimited
 * and Latin/digits are untouched, so mixed text ("用 TopK 激活") works as expected.
 *
 * `expandCjk` runs inside SQLite (registered as the `zp_fts` function on every connection, used by the chunk
 * triggers), and on queries in `ftsMatchQuery`, so both sides always agree.
 */

const CJK_RUN = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]+/gu;

/** Replace each han/kana run by space-separated overlapping bigrams (single characters stay as they are). */
export function expandCjk(text: string | null | undefined): string {
  if (!text) return "";
  return text.replace(CJK_RUN, (run) => {
    const chars = Array.from(run);
    if (chars.length === 1) return ` ${run} `;
    const grams: string[] = [];
    for (let i = 0; i < chars.length - 1; i++) grams.push(chars[i] + chars[i + 1]);
    return ` ${grams.join(" ")} `;
  });
}

/**
 * FTS5 MATCH expression for free user text: bare word tokens OR-ed (BM25 ranks by how many/rare), so punctuation
 * and FTS operators in the text can never become syntax errors. Returns null when there is nothing to match.
 */
export function ftsMatchQuery(query: string): string | null {
  const tokens = expandCjk(query).match(/[\p{L}\p{N}_]+/gu) ?? [];
  if (tokens.length === 0) return null;
  return [...new Set(tokens)].map((w) => `"${w}"`).join(" OR ");
}
