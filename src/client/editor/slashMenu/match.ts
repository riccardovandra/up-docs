import { SLASH_ITEMS, type SlashItem } from "./items.ts";

const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
const squash = (text: string) => text.toLowerCase().replace(/\s+/g, "");

/** Whether `query`'s characters appear in `text` in order. */
const isSubsequence = (query: string, text: string) => {
  let at = 0;
  for (const char of text) if (char === query[at]) at++;
  return at === query.length;
};

/** How well one name matches: exact, then prefix, then a word's prefix, then anywhere. */
function nameScore(name: string, query: string, squashed: string): number {
  const full = normalize(name);
  const tight = squash(name);
  if (full === query || tight === squashed) return 100;
  if (tight.startsWith(squashed)) return 80;
  if (full.split(" ").some((word) => word.startsWith(query))) return 60;
  if (tight.includes(squashed)) return 40;
  return 0;
}

/**
 * How well `item` matches `query`, 0 for not at all. The title counts a
 * little more than an alias; a loose in-order match of the title counts least.
 */
export function slashScore(item: SlashItem, query: string): number {
  const normal = normalize(query);
  const squashed = squash(query);
  if (squashed === "") return 1;
  let best = nameScore(item.title, normal, squashed);
  if (best > 0) best += 5;
  for (const alias of item.aliases) best = Math.max(best, nameScore(alias, normal, squashed));
  if (best === 0 && squashed.length >= 3 && isSubsequence(squashed, squash(item.title))) best = 10;
  return best;
}

/** The items matching `query`, best first; ties keep the menu order. An empty query lists all. */
export function filterSlashItems(
  items: ReadonlyArray<SlashItem>,
  query: string,
): ReadonlyArray<SlashItem> {
  return items
    .map((item, index) => ({ item, index, score: slashScore(item, query) }))
    .filter((entry) => entry.score > 0)
    .toSorted((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.item);
}

/** Whether any item matches; the menu closes on a space when none do. */
export const hasSlashMatches = (query: string): boolean =>
  filterSlashItems(SLASH_ITEMS, query).length > 0;
