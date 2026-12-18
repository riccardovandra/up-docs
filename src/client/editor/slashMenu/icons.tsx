import type { ReactNode } from "react";

import {
  ChecklistIcon,
  CodeIcon,
  DrawIcon,
  ImageIcon,
  LinkedDiagramIcon,
  ListIcon,
  TableIcon,
} from "../../doc/toolbar/icons.tsx";
import type { SlashIcon } from "./items.ts";

/** 18px line icons in the current text colour, matching the toolbar's. */
function Line(props: { readonly children: ReactNode }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {props.children}
    </svg>
  );
}

const glyph = (text: string) => <span className="slash-menu-glyph">{text}</span>;

const ICONS: Record<SlashIcon, () => ReactNode> = {
  text: () => glyph("Aa"),
  h1: () => glyph("H1"),
  h2: () => glyph("H2"),
  h3: () => glyph("H3"),
  bullet: () => <ListIcon />,
  numbered: () => (
    <Line>
      <path d="M6.5 4h7.5M6.5 8h7.5M6.5 12h7.5M2.5 2.8l1-.5v3.2M2.2 9.5c.3-.6 1.8-.6 1.8.3 0 .7-1.8 1.4-1.8 2.2h1.9" />
    </Line>
  ),
  todo: () => <ChecklistIcon />,
  toggle: () => (
    <Line>
      <path d="M2.5 3.5l3 2.5-3 2.5z" />
      <path d="M8 6h6M6 11h8" />
    </Line>
  ),
  "toggle-h1": () => glyph("▸H1"),
  "toggle-h2": () => glyph("▸H2"),
  "toggle-h3": () => glyph("▸H3"),
  quote: () => (
    <Line>
      <path d="M3 3v10M6.5 5h7M6.5 8h7M6.5 11h4.5" />
    </Line>
  ),
  divider: () => (
    <Line>
      <path d="M2 8h12" />
    </Line>
  ),
  table: () => <TableIcon />,
  image: () => <ImageIcon />,
  video: () => (
    <Line>
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <path d="M6.8 6v4l3.4-2z" />
    </Line>
  ),
  upload: () => (
    <Line>
      <path d="M8 10.5V2.5M5 5.5l3-3 3 3M2.5 10v2.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V10" />
    </Line>
  ),
  embed: () => (
    <Line>
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M4.5 6h7M4.5 8.5h7M4.5 11h4" />
    </Line>
  ),
  code: () => <CodeIcon />,
  diagram: () => <DrawIcon />,
  mermaid: () => (
    <Line>
      <rect x="5.5" y="1.8" width="5" height="3.4" rx="1" />
      <rect x="1.8" y="10.8" width="5" height="3.4" rx="1" />
      <rect x="9.2" y="10.8" width="5" height="3.4" rx="1" />
      <path d="M8 5.2v2.8M4.3 10.8V8h7.4v2.8" />
    </Line>
  ),
  drawio: () => <LinkedDiagramIcon />,
  design: () => (
    <Line>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M2 5.5h12M6 5.5v8" />
    </Line>
  ),
};

export function SlashItemIcon(props: { readonly icon: SlashIcon }) {
  return <span className="slash-menu-icon">{ICONS[props.icon]()}</span>;
}
