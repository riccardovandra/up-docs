import { useEffect, useState, type MouseEvent } from "react";

import { ContextMenu, MenuItem, MenuSeparator } from "./home/Menu.tsx";
import { CloseIcon, DiagramIcon, DocIcon, HomeIcon, PlusIcon } from "./home/icons.tsx";
import {
  closeOpenTab,
  closeOtherTabs,
  enableOpenTabs,
  openTabKey,
  openTabKind,
  pinOpenTab,
  rememberTab,
  tabInitials,
  unpinOpenTab,
  type OpenTab,
} from "./openTabs.ts";
import { PlanIcon } from "./plans/PlanIcon.tsx";
import { SheetIcon } from "./sheets/SheetIcon.tsx";
import { TabPalette } from "./TabPalette.tsx";
import { isLibraryRoute, navigate, parseRoute, subscribePathname, type Route } from "./router.ts";
import "./home/home.css";

const follow = (path: string) => (event: MouseEvent) => {
  if (event.metaKey || event.ctrlKey) return;
  event.preventDefault();
  navigate(path);
};

function TabIcon(props: { readonly tabKey: string }) {
  const kind = openTabKind(props.tabKey);
  if (kind === "diagram") return <DiagramIcon size={14} />;
  if (kind === "sheet") return <SheetIcon size={14} />;
  if (kind === "plan") return <PlanIcon size={14} />;
  return <DocIcon size={14} />;
}

interface TabMenu {
  readonly tab: OpenTab;
  readonly pinned: boolean;
  readonly at: { readonly x: number; readonly y: number };
}

/**
 * Home, then pinned tabs (the same in every project, shown by their initials),
 * then one tab per open doc, diagram, sheet or plan, then + to open anything.
 * Right-click a tab to pin, unpin or close it; Cmd/Ctrl+T opens the palette.
 */
export function OpenTabsStrip(props: {
  readonly tabs: ReadonlyArray<OpenTab>;
  readonly pinned: ReadonlyArray<OpenTab>;
  readonly route: Route;
  /** False in a frame locked to one project: no palette and no pinning there. */
  readonly canOpen: boolean;
}) {
  const { canOpen } = props;
  const activeKey = openTabKey(props.route);
  const [palette, setPalette] = useState(false);
  const [menu, setMenu] = useState<TabMenu | null>(null);

  useEffect(() => {
    if (!canOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== "t") return;
      event.preventDefault();
      setMenu(null);
      setPalette(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canOpen]);

  const contextMenu = (tab: OpenTab, pinned: boolean) => (event: MouseEvent) => {
    if (!canOpen) return;
    event.preventDefault();
    setMenu({ tab, pinned, at: { x: event.clientX, y: event.clientY } });
  };

  const closeMenu = () => setMenu(null);

  return (
    <nav className="open-tabs" aria-label="Open docs">
      <a
        href="/"
        className="open-tab open-tab-home"
        aria-label="UP Docs home"
        aria-current={isLibraryRoute(props.route) ? "page" : undefined}
        onClick={follow("/")}
      >
        <HomeIcon size={15} />
      </a>
      {props.pinned.map((tab) => (
        <a
          key={tab.key}
          href={tab.path}
          className="open-tab open-tab-pinned"
          title={`${tab.title} (pinned)`}
          aria-label={`${tab.title}, pinned`}
          aria-current={tab.key === activeKey ? "page" : undefined}
          onClick={follow(tab.path)}
          onContextMenu={contextMenu(tab, true)}
        >
          <span className="open-tab-initials">{tabInitials(tab.title)}</span>
        </a>
      ))}
      {props.pinned.length > 0 && props.tabs.length > 0 ? (
        <span className="open-tabs-rule" aria-hidden="true" />
      ) : null}
      {props.tabs.map((tab) => (
        <div
          key={tab.key}
          className="open-tab"
          aria-current={tab.key === activeKey ? "page" : undefined}
          onAuxClick={(event) => {
            if (event.button === 1) closeOpenTab(tab.key);
          }}
          onContextMenu={contextMenu(tab, false)}
        >
          <a href={tab.path} className="open-tab-link" onClick={follow(tab.path)}>
            <TabIcon tabKey={tab.key} />
            <span className="open-tab-title">{tab.title}</span>
          </a>
          <button
            type="button"
            className="open-tab-close"
            aria-label={`Close ${tab.title}`}
            onClick={() => closeOpenTab(tab.key)}
          >
            <CloseIcon size={13} />
          </button>
        </div>
      ))}
      {canOpen ? (
        <button
          type="button"
          className="open-tabs-new"
          aria-label="Open in a new tab"
          title="Open in a new tab (Ctrl+T)"
          aria-haspopup="dialog"
          aria-expanded={palette}
          onClick={() => setPalette(true)}
        >
          <PlusIcon size={16} />
        </button>
      ) : null}
      {palette ? (
        <TabPalette pinned={props.pinned} open={props.tabs} onClose={() => setPalette(false)} />
      ) : null}
      {menu ? (
        <ContextMenu label={`Actions for ${menu.tab.title}`} at={menu.at} onClose={closeMenu}>
          <MenuItem
            onSelect={() => {
              closeMenu();
              if (menu.pinned) unpinOpenTab(menu.tab.key);
              else pinOpenTab(menu.tab.path, menu.tab.title);
            }}
          >
            {menu.pinned ? "Unpin from tabs" : "Pin to tabs"}
          </MenuItem>
          <MenuItem
            onSelect={() => {
              closeMenu();
              setPalette(true);
            }}
          >
            New tab
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            disabled={menu.pinned}
            onSelect={() => {
              closeMenu();
              closeOpenTab(menu.tab.key);
            }}
          >
            Close tab
          </MenuItem>
          <MenuItem
            disabled={props.tabs.every((tab) => tab.key === menu.tab.key)}
            onSelect={() => {
              closeMenu();
              closeOtherTabs(menu.tab.key);
            }}
          >
            Close other tabs
          </MenuItem>
        </ContextMenu>
      ) : null}
    </nav>
  );
}

/**
 * Every doc, diagram, sheet and plan visited, however it was reached, gets a tab.
 * Cmd/Ctrl-click on a link to one opens it in a background tab, as a browser would.
 */
export function startOpenTabs(): void {
  enableOpenTabs();
  const visit = () => rememberTab(window.location.pathname);
  visit();
  subscribePathname(visit);
  window.addEventListener(
    "click",
    (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.button !== 0) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement)) return;
      const url = new URL(link.href);
      if (url.origin !== window.location.origin) return;
      if (openTabKey(parseRoute(url.pathname)) === null) return;
      event.preventDefault();
      event.stopPropagation();
      rememberTab(url.pathname);
    },
    { capture: true },
  );
}
