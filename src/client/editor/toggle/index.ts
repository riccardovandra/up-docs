/**
 * Toggle blocks and toggle headings.
 *
 * S2 owns this; S3 (slash menu) calls these commands:
 * - `editor.commands.setToggle()`: makes the current paragraph or heading a toggle
 *   (its text becomes the title), or inserts an empty toggle after the current
 *   block; the caret goes to the title.
 * - `editor.commands.setToggleHeading(level: 1 | 2 | 3)`: the same, as a toggle
 *   heading. On a toggle's title, both change its heading level instead.
 */
export { Toggle, ToggleContent, ToggleExtensions, ToggleSummary } from "./toggleNodes.ts";
export type { ToggleHeadingLevel } from "./toggleMarkdown.ts";
