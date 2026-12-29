import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";

import { linkParts } from "./planLogic.ts";

/** Text with its web links live. */
export function LinkedText(props: { readonly text: string }) {
  return linkParts(props.text).map((part, index) =>
    part.href === null ? (
      part.text
    ) : (
      <a key={index} href={part.href} target="_blank" rel="noopener noreferrer" className="plan-link">
        {part.text}
      </a>
    ),
  );
}

/** A text box as tall as its text. Its unsent draft counts as unsaved when the page is left. */
export function DraftBox(props: {
  readonly label: string;
  readonly value: string;
  readonly saved: string;
  readonly placeholder?: string | undefined;
  readonly maxLength: number;
  readonly className?: string;
  readonly autoFocus?: boolean;
  readonly onChange: (value: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  readonly onBlur?: () => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [props.value]);
  useEffect(() => {
    if (!props.autoFocus) return;
    box.current?.focus();
    box.current?.setSelectionRange(props.value.length, props.value.length);
    // Only when it appears.
  }, []);
  return (
    <textarea
      ref={box}
      rows={1}
      className={`plan-box ${props.className ?? ""}`}
      aria-label={props.label}
      placeholder={props.placeholder}
      maxLength={props.maxLength}
      value={props.value}
      data-plan-draft={props.value.trim() !== props.saved.trim() ? "" : undefined}
      onChange={(event) => props.onChange(event.target.value)}
      onKeyDown={props.onKeyDown}
      onBlur={props.onBlur}
    />
  );
}

/**
 * Text that is edited where it stands: a click opens it, Enter or a click
 * elsewhere saves, Escape leaves it as it was. In longer text (`multiline`)
 * Enter starts a line, and Cmd/Ctrl+Enter saves.
 */
export function InlineText(props: {
  readonly label: string;
  readonly value: string;
  /** Shown to an editor while there is no text. */
  readonly placeholder?: string;
  readonly canEdit: boolean;
  readonly maxLength: number;
  readonly multiline?: boolean;
  /** Empty text is not saved. */
  readonly required?: boolean;
  readonly className?: string;
  readonly startOpen?: boolean;
  readonly onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(
    props.startOpen && props.canEdit ? props.value : null,
  );
  const shown = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  // Escape removes the box, and some browsers then send a last blur.
  const settled = useRef(false);

  useEffect(() => {
    if (draft === null && refocus.current) shown.current?.focus();
    refocus.current = false;
  }, [draft]);

  const open = () => {
    settled.current = false;
    setDraft(props.value);
  };
  const close = (save: boolean, keyboard: boolean) => {
    if (settled.current || draft === null) return;
    settled.current = true;
    refocus.current = keyboard;
    const next = props.multiline ? draft.trim() : draft.replace(/\s+/g, " ").trim();
    if (save && next !== props.value && (next || !props.required)) props.onSave(next);
    setDraft(null);
  };

  if (draft !== null) {
    return (
      <DraftBox
        autoFocus
        label={props.label}
        value={draft}
        saved={props.value}
        placeholder={props.placeholder}
        maxLength={props.maxLength}
        className={props.className ?? ""}
        onChange={setDraft}
        onBlur={() => close(true, false)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close(false, true);
          } else if (
            event.key === "Enter" &&
            (!props.multiline || event.metaKey || event.ctrlKey)
          ) {
            event.preventDefault();
            close(true, true);
          }
        }}
      />
    );
  }

  const text = props.value ? <LinkedText text={props.value} /> : null;
  if (!props.canEdit) {
    return text ? <div className={`plan-text ${props.className ?? ""}`}>{text}</div> : null;
  }
  return (
    <div
      ref={shown}
      role="button"
      tabIndex={0}
      title="Click to edit"
      aria-label={props.value ? undefined : props.label}
      className={`plan-text editable${text ? "" : " empty"} ${props.className ?? ""}`}
      onClick={(event: MouseEvent) => {
        if ((event.target as Element).closest("a")) return;
        // Selecting text to copy it is not a wish to edit.
        if (window.getSelection()?.toString()) return;
        open();
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        open();
      }}
    >
      {text ?? props.placeholder}
    </div>
  );
}

/** "+ Add a task": turns into a box, and stays open after Enter for the next one. */
export function AddLine(props: {
  readonly label: string;
  readonly placeholder: string;
  readonly maxLength: number;
  readonly className?: string;
  readonly startOpen?: boolean;
  /** Adding one is enough: closes after the first. */
  readonly once?: boolean;
  readonly onAdd: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(props.startOpen ? "" : null);
  const add = (): boolean => {
    const text = (draft ?? "").replace(/\s+/g, " ").trim();
    if (text) props.onAdd(text);
    return text !== "";
  };
  return (
    <div className={`plan-add ${props.className ?? ""}${draft === null ? "" : " open"}`}>
      <span className="plan-add-plus" aria-hidden="true">
        +
      </span>
      {draft === null ? (
        <button type="button" className="plan-add-button" onClick={() => setDraft("")}>
          {props.label}
        </button>
      ) : (
        <DraftBox
          autoFocus
          label={props.label}
          value={draft}
          saved=""
          placeholder={props.placeholder}
          maxLength={props.maxLength}
          onChange={setDraft}
          onBlur={() => {
            add();
            setDraft(null);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              setDraft(add() && !props.once ? "" : null);
            } else if (event.key === "Escape") {
              event.preventDefault();
              setDraft(null);
            }
          }}
        />
      )}
    </div>
  );
}
