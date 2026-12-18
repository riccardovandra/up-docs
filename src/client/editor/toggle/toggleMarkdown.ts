import type {
  JSONContent,
  MarkdownLexerConfiguration,
  MarkdownParseHelpers,
  MarkdownRendererHelpers,
  MarkdownToken,
  MarkdownTokenizer,
} from "@tiptap/core";

/**
 * Toggles are stored as standard HTML, which GitHub renders and agents read:
 *
 *     <details open data-heading="2">
 *     <summary>Title</summary>
 *
 *     Body, any markdown blocks.
 *
 *     </details>
 *
 * `open` is saved like Notion's open state; `data-heading` (1-3) marks a toggle
 * heading. The summary holds inline markdown with HTML entities escaped.
 */

export type ToggleHeadingLevel = 1 | 2 | 3;

export interface ToggleAttrs {
  readonly open: boolean;
  readonly heading: ToggleHeadingLevel | null;
}

interface ToggleToken extends MarkdownToken {
  readonly type: "toggle";
  readonly raw: string;
  readonly open: boolean;
  readonly heading: ToggleHeadingLevel | null;
  readonly summary: Array<MarkdownToken>;
  readonly tokens: Array<MarkdownToken>;
}

const OPEN_TAG = /^ {0,3}<details(\s[^>]*)?>/i;
const OPEN_LINE = /^ {0,3}<details(\s[^>]*)?>/i;
const CLOSE_LINE = /^ {0,3}<\/details>[ \t]*$/i;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

export function headingLevel(value: unknown): ToggleHeadingLevel | null {
  const level = Number(value);
  return level === 1 || level === 2 || level === 3 ? level : null;
}

/** Reads `open` and `data-heading` from the attributes of an opening tag. */
export function parseDetailsAttrs(attrs: string): ToggleAttrs {
  // Quoted values first, so `data-x="open"` is not read as the open flag.
  const bare = attrs.replace(/=\s*("[^"]*"|'[^']*'|[^\s>]+)/g, "=");
  const heading = /\bdata-heading\s*=\s*["']?(\d)/i.exec(attrs)?.[1];
  return { open: /(^|\s)open(\s|=|$)/i.test(bare), heading: headingLevel(heading) };
}

export function detailsOpenTag({ open, heading }: ToggleAttrs): string {
  return `<details${open ? " open" : ""}${heading ? ` data-heading="${heading}"` : ""}>`;
}

interface DetailsParts {
  readonly raw: string;
  readonly attrs: ToggleAttrs;
  readonly summary: string;
  readonly body: string;
}

/**
 * Splits a `<details>` block at the start of `src`: its attributes, summary and
 * body. The block ends at the `</details>` line that matches it, counting nested
 * toggles and skipping fenced code. Undefined when `src` holds no whole block.
 */
export function splitDetails(src: string): DetailsParts | undefined {
  const open = OPEN_TAG.exec(src);
  if (!open) return undefined;
  let rest = src.slice(open[0].length);
  let consumed = open[0].length;

  let summary = "";
  const summaryOpen = /^\s*<summary(\s[^>]*)?>/i.exec(rest);
  if (summaryOpen) {
    const close = rest.search(/<\/summary>/i);
    // A summary never spans a blank line; an unclosed one is not a toggle.
    const blank = rest.search(/\n[ \t]*\n/);
    if (close === -1 || (blank !== -1 && blank < close)) return undefined;
    summary = rest.slice(summaryOpen[0].length, close);
    const after = close + "</summary>".length;
    rest = rest.slice(after);
    consumed += after;
  }
  // The opening line (or the summary's) ends here; nothing else may follow on it.
  const lineEnd = /^[ \t]*(\n|$)/.exec(rest);
  if (!lineEnd) return undefined;
  rest = rest.slice(lineEnd[0].length);
  consumed += lineEnd[0].length;

  const lines = rest.split("\n");
  let depth = 0;
  let fence: string | null = null;
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const fenceMatch = FENCE.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1]![0] === fence[0] && fenceMatch[1]!.length >= fence.length) {
        fence = null;
      }
    } else if (fenceMatch) {
      fence = fenceMatch[1]!;
    } else if (OPEN_LINE.test(line) && !/<\/details>/i.test(line)) {
      // A one-line `<details>…</details>` opens and closes on its own line.
      depth += 1;
    } else if (CLOSE_LINE.test(line)) {
      if (depth === 0) {
        const body = rest.slice(0, offset);
        const end = consumed + offset + line.length + (i < lines.length - 1 ? 1 : 0);
        return {
          raw: src.slice(0, end),
          attrs: parseDetailsAttrs(open[1] ?? ""),
          summary: summary.trim(),
          body: body.replace(/^(?:[ \t]*\n)+/, "").trimEnd(),
        };
      }
      depth -= 1;
    }
    offset += line.length + 1;
  }
  return undefined;
}

/**
 * Simple HTML in a summary, as GitHub authors write it, read as markdown: bold,
 * italic and code keep their marks, line breaks become spaces, other tags go.
 */
export function summaryMarkdown(summary: string): string {
  return summary
    .replace(/<\/?(?:b|strong)>/gi, "**")
    .replace(/<\/?(?:i|em)>/gi, "*")
    .replace(/<\/?code>/gi, "`")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/?[a-z][^>]*>/gi, "");
}

/**
 * Inside a list item marked reads paragraphs as loose `text` tokens; a body
 * holds blocks, so they are read back as paragraphs.
 */
const asBlock = (token: MarkdownToken): MarkdownToken =>
  token.type === "text" && token.tokens ? { ...token, type: "paragraph" } : token;

export const toggleTokenizer: MarkdownTokenizer = {
  name: "toggle",
  level: "block",
  start: (src) => {
    const match = /^ {0,3}<details[\s>]/im.exec(src);
    return match ? match.index : -1;
  },
  tokenize: (src, _tokens, lexer: MarkdownLexerConfiguration): ToggleToken | undefined => {
    const parts = splitDetails(src);
    if (!parts) return undefined;
    return {
      type: "toggle",
      raw: parts.raw,
      open: parts.attrs.open,
      heading: parts.attrs.heading,
      summary: parts.summary ? lexer.inlineTokens(summaryMarkdown(parts.summary)) : [],
      tokens: parts.body ? lexer.blockTokens(parts.body).map(asBlock) : [],
    };
  },
};

export function parseToggleToken(
  token: MarkdownToken,
  helpers: MarkdownParseHelpers,
): JSONContent | Array<JSONContent> {
  const toggle = token as ToggleToken;
  const parseBlocks = helpers.parseBlockChildren ?? helpers.parseChildren;
  const body = parseBlocks(toggle.tokens ?? []);
  return helpers.createNode("toggle", { open: toggle.open, heading: toggle.heading }, [
    helpers.createNode("toggleSummary", {}, textOnly(helpers.parseInline(toggle.summary ?? []))),
    helpers.createNode("toggleContent", {}, body.length > 0 ? body : [{ type: "paragraph" }]),
  ]);
}

/** A summary holds marked text only: images, breaks and stray HTML become their text. */
function textOnly(nodes: ReadonlyArray<JSONContent>): Array<JSONContent> {
  return nodes.flatMap((node) => {
    if (node.type === "text") return node.text ? [node] : [];
    return textOnly(node.content ?? []);
  });
}

export function renderToggle(node: JSONContent, helpers: MarkdownRendererHelpers): string {
  const [summary, content] = node.content ?? [];
  const render = (child: JSONContent | undefined, index: number) =>
    !child ? "" : (helpers.renderChild?.(child, index) ?? helpers.renderChildren([child]));
  const title = render(summary, 0).replace(/\n+/g, " ").trim();
  const body = render(content, 1).trim();
  const attrs = { open: node.attrs?.open === true, heading: headingLevel(node.attrs?.heading) };
  const head = `${detailsOpenTag(attrs)}\n<summary>${title}</summary>`;
  return body ? `${head}\n\n${body}\n\n</details>` : `${head}\n\n</details>`;
}
