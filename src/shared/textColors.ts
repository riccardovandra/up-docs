// Text color and highlight, stored in tab markdown as inline HTML with a
// named color, so other markdown readers still show the words:
//   <span data-color="red">words</span>     text color
//   <mark data-color="yellow">words</mark>  highlight
// Only these names are colors; any other value stays literal text.

export const TEXT_COLORS = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
] as const;

export type TextColor = (typeof TEXT_COLORS)[number];

export const isTextColor = (value: unknown): value is TextColor =>
  typeof value === "string" && (TEXT_COLORS as ReadonlyArray<string>).includes(value);

const NAMES = TEXT_COLORS.join("|");

/** The opening and closing tags of both marks, for stripping them from visible text. */
export const COLOR_TAG_PATTERN = new RegExp(
  `<span data-color="(?:${NAMES})">|<mark data-color="(?:${NAMES})">|</span>|</mark>`,
  "g",
);

/** One colored run at the start of `src`: tag, color name and the markdown inside. */
export function matchColorTag(
  tag: "span" | "mark",
  src: string,
): { readonly raw: string; readonly color: TextColor; readonly inner: string } | null {
  const match = new RegExp(`^<${tag} data-color="(${NAMES})">([\\s\\S]+?)</${tag}>`).exec(src);
  if (!match || !isTextColor(match[1])) return null;
  return { raw: match[0], color: match[1], inner: match[2]! };
}
