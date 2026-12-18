export interface TextCounts {
  readonly words: number;
  readonly characters: number;
}

/**
 * Scripts written without spaces between words. Each of their characters
 * counts as a word, as Word and Google Docs do.
 */
const UNSPACED = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}`;
const TOKEN = new RegExp(`[${UNSPACED}]|[^\\s${UNSPACED}]+`, "gu");
const WORDLIKE = /[\p{L}\p{N}]/u;
const LINE_BREAKS = /[\n\r\u2028\u2029]/g;

let graphemes: Intl.Segmenter | null | undefined;
const graphemeSegmenter = () => {
  if (graphemes === undefined) {
    graphemes =
      typeof Intl !== "undefined" && "Segmenter" in Intl
        ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
        : null;
  }
  return graphemes;
};

/**
 * Words in plain text: runs between whitespace that hold a letter or a digit,
 * so "-", "#" and "—" alone are not words, while "well-known" and "don't" are
 * one each. Han, kana and Thai characters count one word apiece.
 */
export function countWords(text: string): number {
  let words = 0;
  for (const [token] of text.matchAll(TOKEN)) if (WORDLIKE.test(token)) words += 1;
  return words;
}

/** Characters as a reader sees them (an emoji is one), spaces included, line breaks not. */
export function countCharacters(text: string): number {
  const flat = text.replace(LINE_BREAKS, "");
  const segmenter = graphemeSegmenter();
  if (!segmenter) return [...flat].length;
  let characters = 0;
  for (const _ of segmenter.segment(flat)) characters += 1;
  return characters;
}

export function countText(text: string): TextCounts {
  return { words: countWords(text), characters: countCharacters(text) };
}
