import { describe, it, expect } from "vitest";
import {
  parseJumpUrl,
  fmtCreators,
  parseParams,
  flattenOutline,
  buildWordsFromChars,
  buildLinesFromWords,
  buildSearchableText,
  findMatchRects,
} from "../src/addon/helpers.js";

describe("parseJumpUrl", () => {
  it("parses zotero://note/jump URLs", () => {
    const result = parseJumpUrl("zotero://note/jump?page=5&target=Fig%203");
    expect(result).toEqual({
      page: 5,
      target: "Fig 3",
      attach: "",
      x: "",
      y: "",
      w: "",
      h: "",
    });
  });

  it("parses HTTP jump URLs", () => {
    const result = parseJumpUrl(
      "http://127.0.0.1:23119/zotero-pair/jump?page=3&target=Table%201&y=400&x=50&w=500&h=20",
    );
    expect(result).toEqual({
      page: 3,
      target: "Table 1",
      attach: "",
      x: "50",
      y: "400",
      w: "500",
      h: "20",
    });
  });

  it("returns null for non-jump URLs", () => {
    expect(parseJumpUrl("https://example.com")).toBeNull();
    expect(parseJumpUrl("zotero://select/items/ABC")).toBeNull();
  });

  it("returns null for missing page", () => {
    expect(parseJumpUrl("zotero://note/jump?target=Foo")).toBeNull();
  });

  it("returns null for page=0", () => {
    expect(parseJumpUrl("zotero://note/jump?page=0")).toBeNull();
  });

  it("returns null for negative page", () => {
    expect(parseJumpUrl("zotero://note/jump?page=-1")).toBeNull();
  });

  it("returns null for null/undefined/empty", () => {
    expect(parseJumpUrl(null)).toBeNull();
    expect(parseJumpUrl(undefined)).toBeNull();
    expect(parseJumpUrl("")).toBeNull();
  });

  it("returns null for URL without query string", () => {
    expect(parseJumpUrl("zotero://note/jump")).toBeNull();
  });

  it("handles attach parameter", () => {
    const result = parseJumpUrl("zotero://note/jump?page=1&attach=ABC123");
    expect(result?.attach).toBe("ABC123");
  });
});

describe("fmtCreators", () => {
  it("formats first+last names", () => {
    expect(
      fmtCreators([
        { firstName: "John", lastName: "Doe" },
        { firstName: "Jane", lastName: "Smith" },
      ]),
    ).toBe("John Doe, Jane Smith");
  });

  it("handles name-only entries", () => {
    expect(fmtCreators([{ name: "OpenAI Team" }])).toBe("OpenAI Team");
  });

  it("handles mixed formats", () => {
    expect(
      fmtCreators([
        { firstName: "Alice", lastName: "Wang" },
        { name: "Consortium" },
      ]),
    ).toBe("Alice Wang, Consortium");
  });

  it("returns empty for empty array", () => {
    expect(fmtCreators([])).toBe("");
  });

  it("returns empty for null/undefined", () => {
    expect(fmtCreators(null as unknown as [])).toBe("");
    expect(fmtCreators(undefined as unknown as [])).toBe("");
  });
});

describe("parseParams", () => {
  it("parses searchParams iterable", () => {
    const params = parseParams({
      searchParams: [
        ["page", "3"],
        ["detail", "lines"],
      ] as [string, string][],
    });
    expect(params).toEqual({ page: "3", detail: "lines" });
  });

  it("parses query object", () => {
    const params = parseParams({ query: { key: "ABC", source: "sidebar" } });
    expect(params).toEqual({ key: "ABC", source: "sidebar" });
  });

  it("merges both sources", () => {
    const params = parseParams({
      searchParams: [["a", "1"]] as [string, string][],
      query: { b: "2" },
    });
    expect(params).toEqual({ a: "1", b: "2" });
  });

  it("returns empty for empty request", () => {
    expect(parseParams({})).toEqual({});
  });
});

describe("flattenOutline", () => {
  it("flattens nested outline", () => {
    const outline = [
      {
        title: "Chapter 1",
        pageIndex: 0,
        items: [
          { title: "Section 1.1", pageIndex: 2 },
          { title: "Section 1.2", pageIndex: 5 },
        ],
      },
      { title: "Chapter 2", pageIndex: 10 },
    ];
    const flat = flattenOutline(outline, 0);
    expect(flat).toEqual([
      { title: "Chapter 1", pageIndex: 0, depth: 0 },
      { title: "Section 1.1", pageIndex: 2, depth: 1 },
      { title: "Section 1.2", pageIndex: 5, depth: 1 },
      { title: "Chapter 2", pageIndex: 10, depth: 0 },
    ]);
  });

  it("handles null/undefined", () => {
    expect(flattenOutline(null, 0)).toEqual([]);
    expect(flattenOutline(undefined, 0)).toEqual([]);
  });

  it("handles empty array", () => {
    expect(flattenOutline([], 0)).toEqual([]);
  });
});

describe("buildWordsFromChars", () => {
  const chars: Array<{
    c: string;
    rect: [number, number, number, number];
    wordBreakAfter?: boolean;
  }> = [
    { c: "H", rect: [10, 10, 20, 20] },
    { c: "i", rect: [20, 10, 25, 20], wordBreakAfter: true },
    { c: "W", rect: [30, 10, 40, 20] },
    { c: "o", rect: [40, 10, 50, 20] },
    { c: "r", rect: [50, 10, 55, 20] },
    { c: "l", rect: [55, 10, 60, 20] },
    { c: "d", rect: [60, 10, 65, 20], wordBreakAfter: true },
  ];

  it("groups chars into words by wordBreakAfter", () => {
    const words = buildWordsFromChars(chars);
    expect(words).toHaveLength(2);
    expect(words[0].text).toBe("Hi");
    expect(words[1].text).toBe("World");
  });

  it("computes bounding rect union", () => {
    const words = buildWordsFromChars(chars);
    expect(words[1].rect[0]).toBe(30); // min x
    expect(words[1].rect[2]).toBe(65); // max x
  });

  it("tracks charIndex", () => {
    const words = buildWordsFromChars(chars);
    expect(words[0].charIndex).toBe(0);
    expect(words[1].charIndex).toBe(2);
  });

  it("handles empty chars", () => {
    expect(buildWordsFromChars([])).toEqual([]);
  });
});

describe("buildLinesFromWords", () => {
  it("groups words on same Y into lines", () => {
    const words = [
      { text: "Hello", rect: [10, 100, 50, 110], charIndex: 0 },
      { text: "World", rect: [55, 100, 100, 110], charIndex: 5 },
      { text: "Next", rect: [10, 120, 50, 130], charIndex: 10 },
    ];
    const lines = buildLinesFromWords(words);
    expect(lines).toHaveLength(2);
    expect(lines[0].text).toBe("Hello World");
    expect(lines[1].text).toBe("Next");
  });

  it("handles empty input", () => {
    expect(buildLinesFromWords([])).toEqual([]);
  });
});

describe("buildSearchableText", () => {
  it("joins chars with spaces at word breaks", () => {
    const chars = [
      { c: "A", wordBreakAfter: true },
      { c: "B" },
      { c: "C", wordBreakAfter: true },
    ];
    const { text, textToChar } = buildSearchableText(chars);
    expect(text).toBe("A BC");
    expect(textToChar).toEqual([0, -1, 1, 2]);
  });
});

describe("findMatchRects", () => {
  it("finds matches with correct rects", () => {
    const chars = [
      { c: "h", rect: [10, 10, 15, 20] as [number, number, number, number] },
      { c: "i", rect: [15, 10, 20, 20] as [number, number, number, number], wordBreakAfter: true },
    ];
    const { text, textToChar } = buildSearchableText(chars);
    const matches = findMatchRects(chars, textToChar, text, "hi", 10);
    expect(matches).toHaveLength(1);
    expect(matches[0].rect).toEqual([10, 10, 20, 20]);
  });

  it("is case-insensitive", () => {
    const chars = [
      { c: "H", rect: [0, 0, 5, 5] as [number, number, number, number] },
      { c: "I", rect: [5, 0, 10, 5] as [number, number, number, number] },
    ];
    const { text, textToChar } = buildSearchableText(chars);
    const matches = findMatchRects(chars, textToChar, text, "hi", 10);
    expect(matches).toHaveLength(1);
  });

  it("respects maxResults", () => {
    const chars = "abababab".split("").map((c, i) => ({
      c,
      rect: [i * 5, 0, i * 5 + 5, 10] as [number, number, number, number],
    }));
    const { text, textToChar } = buildSearchableText(chars);
    const matches = findMatchRects(chars, textToChar, text, "ab", 2);
    expect(matches).toHaveLength(2);
  });

  it("returns empty for no match", () => {
    const chars = [{ c: "x", rect: [0, 0, 5, 5] as [number, number, number, number] }];
    const { text, textToChar } = buildSearchableText(chars);
    expect(findMatchRects(chars, textToChar, text, "z", 10)).toEqual([]);
  });
});
