import { Mark } from "@tiptap/core";

import { isTextColor, matchColorTag, type TextColor } from "../../shared/textColors.ts";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    textColor: {
      /** Colors the selected text with a palette color. */
      setTextColor: (color: TextColor) => ReturnType;
      /** Returns the selected text to the default color. */
      unsetTextColor: () => ReturnType;
    };
    highlight: {
      /** Highlights the selected text with a palette color. */
      setHighlight: (color: TextColor) => ReturnType;
      /** Removes the highlight from the selected text. */
      unsetHighlight: () => ReturnType;
    };
  }
}

/** A palette-colored mark stored as `<tag data-color="name">…</tag>` in markdown. */
const colorMark = (name: "textColor" | "highlight", tag: "span" | "mark") =>
  Mark.create({
    name,

    addAttributes() {
      return {
        color: {
          default: null,
          parseHTML: (element) => {
            const color = element.getAttribute("data-color");
            return isTextColor(color) ? color : null;
          },
          renderHTML: (attributes) => ({ "data-color": attributes.color }),
        },
      };
    },

    parseHTML() {
      return [
        {
          tag: `${tag}[data-color]`,
          getAttrs: (element) => (isTextColor(element.getAttribute("data-color")) ? null : false),
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      return [
        tag,
        { ...HTMLAttributes, class: `doc-${name === "textColor" ? "color" : "highlight"}` },
        0,
      ];
    },

    parseMarkdown(token, helpers) {
      return helpers.applyMark(name, helpers.parseInline(token.tokens ?? []), {
        color: token.color,
      });
    },

    renderMarkdown(node, helpers) {
      const color = node.attrs?.color;
      const inner = helpers.renderChildren(node);
      return isTextColor(color) ? `<${tag} data-color="${color}">${inner}</${tag}>` : inner;
    },

    markdownTokenizer: {
      name,
      level: "inline",
      start: (src) => src.indexOf(`<${tag} data-color=`),
      tokenize(src, _tokens, lexer) {
        const match = matchColorTag(tag, src);
        if (!match) return undefined;
        return {
          type: name,
          raw: match.raw,
          color: match.color,
          tokens: lexer.inlineTokens(match.inner),
        };
      },
    },
  });

export const TextColorMark = colorMark("textColor", "span").extend({
  addCommands() {
    return {
      setTextColor:
        (color) =>
        ({ commands }) =>
          commands.setMark(this.name, { color }),
      unsetTextColor:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name, { extendEmptyMarkRange: true }),
    };
  },
});

export const HighlightMark = colorMark("highlight", "mark").extend({
  addCommands() {
    return {
      setHighlight:
        (color) =>
        ({ commands }) =>
          commands.setMark(this.name, { color }),
      unsetHighlight:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name, { extendEmptyMarkRange: true }),
    };
  },
});
