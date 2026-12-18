import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

import { CheckIcon } from "./icons.tsx";

const menuItems = (menu: HTMLElement | null) => [
  ...(menu?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)") ?? []),
];

const MARGIN = 8;

/**
 * An open menu: focus starts on the checked item (else the first), arrow keys,
 * Home/End and Escape work as in a native menu, and a press outside it (and
 * outside `keepOpenFor`) closes it. `at` places it at a point, for right-click.
 */
function MenuPanel(props: {
  readonly id?: string;
  readonly label: string;
  readonly className: string;
  readonly at?: { readonly x: number; readonly y: number } | undefined;
  readonly keepOpenFor?: RefObject<HTMLElement | null>;
  readonly onDismiss: () => void;
  readonly onEscape: () => void;
  readonly children: ReactNode;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const { onDismiss } = props;

  // On a narrow screen the menu can hang past the window edge; shift it back inside.
  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    const width = document.documentElement.clientWidth;
    const rect = element.getBoundingClientRect();
    const shift =
      rect.right > width - MARGIN
        ? width - MARGIN - rect.right
        : rect.left < MARGIN
          ? MARGIN - rect.left
          : 0;
    if (props.at) {
      const height = document.documentElement.clientHeight;
      element.style.left = `${Math.max(MARGIN, rect.left + shift)}px`;
      if (rect.bottom > height - MARGIN) {
        element.style.top = `${Math.max(MARGIN, height - MARGIN - rect.height)}px`;
      }
      return;
    }
    if (shift === 0) return;
    element.style.left = `${element.offsetLeft + shift}px`;
    element.style.right = "auto";
  }, [props.at]);

  useEffect(() => {
    const list = menuItems(menu.current);
    (list.find((item) => item.getAttribute("aria-checked") === "true") ?? list[0])?.focus();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !props.keepOpenFor?.current?.contains(target)) {
        onDismiss();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    // A menu at a point stays where it opened; scrolling away closes it.
    const onScroll = () => onDismiss();
    if (props.at) window.addEventListener("scroll", onScroll, { capture: true, once: true });
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [onDismiss, props.at, props.keepOpenFor]);

  const onKeyDown = (event: KeyboardEvent) => {
    const list = menuItems(menu.current);
    const index = list.indexOf(document.activeElement as HTMLElement);
    const focusAt = (next: number) => list[(next + list.length) % list.length]?.focus();
    switch (event.key) {
      case "ArrowDown":
        focusAt(index + 1);
        break;
      case "ArrowUp":
        focusAt(index - 1);
        break;
      case "Home":
        focusAt(0);
        break;
      case "End":
        focusAt(list.length - 1);
        break;
      case "Escape":
        props.onEscape();
        break;
      case "Tab":
        onDismiss();
        return;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const panel = (
    <div
      ref={menu}
      id={props.id}
      role="menu"
      aria-label={props.label}
      className={props.at ? `${props.className} at-point` : props.className}
      style={props.at ? { left: props.at.x, top: props.at.y } : undefined}
      onKeyDown={onKeyDown}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      {props.children}
    </div>
  );
  // Fixed to the window, outside any container that would clip or offset it.
  return props.at ? createPortal(panel, document.body) : panel;
}

/**
 * A button that opens a popover menu. Arrow keys, Home/End and Escape work as
 * in a native menu; clicking outside closes it. `children` receives `close`.
 * With `contextFor`, right-clicking that element opens the same menu where the
 * pointer is.
 */
export function Menu(props: {
  readonly label: string;
  readonly trigger: ReactNode;
  readonly triggerClassName?: string;
  readonly align?: "start" | "end";
  readonly contextFor?: RefObject<HTMLElement | null>;
  readonly children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState<false | true | { x: number; y: number }>(false);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const { contextFor } = props;

  useEffect(() => {
    const element = contextFor?.current;
    if (!element) return;
    const onContextMenu = (event: MouseEvent) => {
      // Inside a text field the browser's own menu (spelling, paste) stays.
      if ((event.target as Element).closest("input, textarea, [contenteditable=true]")) return;
      event.preventDefault();
      setOpen({ x: event.clientX, y: event.clientY });
    };
    element.addEventListener("contextmenu", onContextMenu);
    return () => element.removeEventListener("contextmenu", onContextMenu);
  }, [contextFor]);

  const dismiss = useCallback(() => setOpen(false), []);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  return (
    <div className="home-menu-wrap">
      <button
        ref={button}
        type="button"
        className={props.triggerClassName ?? "home-icon-button"}
        aria-label={props.label}
        aria-haspopup="menu"
        aria-expanded={open !== false}
        aria-controls={open !== false ? menuId : undefined}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen((value) => value === false);
        }}
      >
        {props.trigger}
      </button>
      {open !== false ? (
        <MenuPanel
          id={menuId}
          label={props.label}
          className={`home-menu ${props.align === "start" ? "align-start" : "align-end"}`}
          at={open === true ? undefined : open}
          keepOpenFor={button}
          onDismiss={dismiss}
          onEscape={close}
        >
          {props.children(close)}
        </MenuPanel>
      ) : null}
    </div>
  );
}

/** A menu with no button of its own, open at a point until `onClose`: a right-click menu. */
export function ContextMenu(props: {
  readonly label: string;
  readonly at: { readonly x: number; readonly y: number };
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <MenuPanel
      label={props.label}
      className="home-menu"
      at={props.at}
      onDismiss={props.onClose}
      onEscape={props.onClose}
    >
      {props.children}
    </MenuPanel>
  );
}

export function MenuItem(props: {
  readonly children: ReactNode;
  readonly onSelect: () => void;
  /** Set for radio and checkbox items; shows a check when true. */
  readonly checked?: boolean;
  readonly kind?: "radio" | "checkbox";
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  readonly danger?: boolean;
}) {
  const role =
    props.kind === "radio"
      ? "menuitemradio"
      : props.kind === "checkbox"
        ? "menuitemcheckbox"
        : "menuitem";
  return (
    <button
      type="button"
      role={role}
      tabIndex={-1}
      disabled={props.disabled}
      aria-checked={props.kind ? props.checked === true : undefined}
      className={props.danger ? "home-menu-item danger" : "home-menu-item"}
      onClick={props.onSelect}
    >
      {props.icon ? <span className="home-menu-item-icon">{props.icon}</span> : null}
      <span className="home-menu-item-label">{props.children}</span>
      {props.kind ? (
        <span className="home-menu-item-check">
          {props.checked ? <CheckIcon size={15} /> : null}
        </span>
      ) : null}
    </button>
  );
}

export const MenuLabel = (props: { readonly children: ReactNode }) => (
  <div className="home-menu-label">{props.children}</div>
);

export const MenuSeparator = () => <div role="separator" className="home-menu-separator" />;
