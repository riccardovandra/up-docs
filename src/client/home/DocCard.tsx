import { memo, useRef, useState, type RefObject } from "react";

import { canEdit, canShare } from "../../shared/access.ts";
import { DOC_STATUS_LABEL } from "../../shared/protocol.ts";
import { useEmbedProject } from "../embedContext.ts";
import {
  isPinnedTab,
  openTabsEnabled,
  pinOpenTab,
  rememberTab,
  unpinOpenTab,
} from "../openTabs.ts";
import { docPath, navigate } from "../router.ts";
import { DocIcon, MoreIcon, PeopleIcon, PinIcon, PlusIcon } from "./icons.tsx";
import { activityLabel, formatDay, previewBlocks, type HomeEntry } from "./homeLogic.ts";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "./Menu.tsx";
import { NoProjectBadge, ProjectBadge, type SwitcherProject } from "./ProjectSwitcher.tsx";
import { FolderCell, MoveToFolderItem } from "./folders/FolderUi.tsx";
import { useOptionalFolders } from "./folders/folderState.tsx";

/** Where a doc may move: the projects the person can see, keyed by id. */
export interface MoveTarget extends SwitcherProject {
  readonly id: string;
}

export interface DocActions {
  readonly moveTargets: ReadonlyArray<MoveTarget>;
  readonly onMove: (entry: HomeEntry, projectId: string | null) => void;
  readonly onCopyLink: (entry: HomeEntry) => void;
  readonly onRename: (entry: HomeEntry) => void;
  readonly onDelete: (entry: HomeEntry) => void;
  readonly onTogglePin: (entry: HomeEntry) => void;
  /**
   * Set inside a locked embed: Move… then picks one of these groups instead of
   * a project, since the frame stays in its one project.
   */
  readonly groups?: ReadonlyArray<string>;
  readonly onGroup?: (entry: HomeEntry, group: string | null) => void;
}

const open = (docId: string) => (event: { preventDefault: () => void }) => {
  event.preventDefault();
  navigate(docPath(docId));
};

/**
 * The miniature page on a card: title, date chip and the first paragraphs as
 * plain static text, cropped by the card. Never an editor, so a grid of
 * hundreds stays cheap.
 */
function Preview(props: { readonly entry: HomeEntry }) {
  const blocks = previewBlocks(props.entry.preview);
  return (
    <div className="doc-card-paper" aria-hidden="true">
      <div className="doc-card-sheet">
        <div className="doc-card-sheet-title">{props.entry.title}</div>
        <div className="doc-card-sheet-meta">
          <span className="doc-card-chip">{formatDay(props.entry.updatedAt)}</span>
          <span className="doc-card-chip">{DOC_STATUS_LABEL[props.entry.status]}</span>
        </div>
        {blocks.length === 0 ? (
          <div className="doc-card-sheet-empty" />
        ) : (
          blocks.map((block, index) =>
            block.heading ? (
              <div key={index} className="doc-card-sheet-heading">
                {block.text}
              </div>
            ) : (
              <p key={index}>{block.text}</p>
            ),
          )
        )}
      </div>
    </div>
  );
}

function DocMenu(props: {
  readonly entry: HomeEntry;
  readonly pinned: boolean;
  readonly actions: DocActions;
  /** Right-clicking this element opens the same menu. */
  readonly contextFor: RefObject<HTMLElement | null>;
}) {
  return (
    <Menu
      label={`Actions for ${props.entry.title}`}
      trigger={<MoreIcon size={16} />}
      contextFor={props.contextFor}
    >
      {(close) => (
        <DocMenuBody
          entry={props.entry}
          pinned={props.pinned}
          actions={props.actions}
          close={close}
        />
      )}
    </Menu>
  );
}

const focusMenuView = (view: HTMLDivElement | null) => {
  const items = [...(view?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];
  (items.find((item) => item.getAttribute("aria-checked") === "true") ?? items[0])?.focus();
};

/** Mounted only while the menu is open, so it always reopens on the main view. */
function DocMenuBody(props: {
  readonly entry: HomeEntry;
  readonly pinned: boolean;
  readonly actions: DocActions;
  readonly close: () => void;
}) {
  const { entry, pinned, actions, close } = props;
  const [moving, setMoving] = useState(false);
  const editable = canEdit(entry.role);
  // Tab actions exist only inside T3 Code, not in a frame locked to one project.
  const locked = useEmbedProject()?.locked === true;
  const tabs = openTabsEnabled() && !locked;

  const move = (projectId: string | null) => {
    close();
    if ((entry.project?.id ?? null) !== projectId) actions.onMove(entry, projectId);
  };

  return (
    // Keyed per view: switching views unmounts the focused item, so focus the new view.
    <div key={moving ? "move" : "main"} ref={focusMenuView}>
      {moving && actions.groups && actions.onGroup ? (
        <>
          <MenuItem onSelect={() => setMoving(false)}>Back</MenuItem>
          <MenuSeparator />
          <MenuLabel>Move to group</MenuLabel>
          {[...actions.groups, null].map((group) => (
            <MenuItem
              key={group ?? ""}
              kind="radio"
              checked={entry.group === group}
              onSelect={() => {
                close();
                if (entry.group !== group) actions.onGroup?.(entry, group);
              }}
            >
              {group ?? "No group"}
            </MenuItem>
          ))}
        </>
      ) : moving ? (
        <>
          <MenuItem onSelect={() => setMoving(false)}>Back</MenuItem>
          <MenuSeparator />
          <MenuLabel>Move to project</MenuLabel>
          <div className="home-menu-scroll">
            {actions.moveTargets.map((target) => (
              <MenuItem
                key={target.id}
                kind="radio"
                checked={entry.project?.id === target.id}
                icon={<ProjectBadge name={target.name} />}
                onSelect={() => move(target.id)}
              >
                {target.name}
              </MenuItem>
            ))}
          </div>
          <MenuItem
            kind="radio"
            checked={entry.project === null}
            icon={<NoProjectBadge />}
            onSelect={() => move(null)}
          >
            No project
          </MenuItem>
        </>
      ) : (
        <>
          <MenuItem
            onSelect={() => {
              close();
              navigate(docPath(entry.id));
            }}
          >
            Open
          </MenuItem>
          {tabs ? (
            <MenuItem
              onSelect={() => {
                close();
                rememberTab(docPath(entry.id));
              }}
            >
              Open in new tab
            </MenuItem>
          ) : null}
          <MenuItem
            onSelect={() => {
              close();
              actions.onTogglePin(entry);
            }}
          >
            {pinned ? "Unpin" : "Pin"}
          </MenuItem>
          {tabs ? <PinToTabsItem entry={entry} close={close} /> : null}
          <MenuItem
            onSelect={() => {
              close();
              actions.onCopyLink(entry);
            }}
          >
            Copy private link
          </MenuItem>
          {editable ? (
            <MenuItem
              onSelect={() => {
                close();
                actions.onRename(entry);
              }}
            >
              Rename
            </MenuItem>
          ) : null}
          {editable ? <MenuItem onSelect={() => setMoving(true)}>Move…</MenuItem> : null}
          <MoveToFolderItem kind="doc" id={entry.id} title={entry.title} close={close} />
          {canShare(entry.role) ? (
            <>
              <MenuSeparator />
              <MenuItem
                danger
                onSelect={() => {
                  close();
                  actions.onDelete(entry);
                }}
              >
                Delete…
              </MenuItem>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

/** Pins the doc's tab so it shows in every project, or unpins it. */
function PinToTabsItem(props: { readonly entry: HomeEntry; readonly close: () => void }) {
  const key = `doc:${props.entry.id}`;
  const pinned = isPinnedTab(key);
  return (
    <MenuItem
      onSelect={() => {
        props.close();
        if (pinned) unpinOpenTab(key);
        else pinOpenTab(docPath(props.entry.id), props.entry.title);
      }}
    >
      {pinned ? "Unpin from tabs" : "Pin to tabs"}
    </MenuItem>
  );
}

const PinnedMark = () => (
  <span className="doc-card-mark" aria-label="Pinned">
    <PinIcon size={16} />
  </span>
);

const SharedMark = () => (
  <span className="doc-card-mark" aria-label="Shared">
    <PeopleIcon size={16} />
  </span>
);

export const DocCard = memo(function DocCard(props: {
  readonly entry: HomeEntry;
  readonly snippet: string | null;
  readonly pinned: boolean;
  readonly actions: DocActions;
}) {
  const { entry } = props;
  const folders = useOptionalFolders();
  const card = useRef<HTMLElement>(null);
  return (
    <article ref={card} className="doc-card" {...folders?.dragProps("doc", entry.id)}>
      <a href={docPath(entry.id)} className="doc-card-link" onClick={open(entry.id)}>
        <Preview entry={entry} />
        <div className="doc-card-footer">
          <span className="doc-card-icon">
            <DocIcon size={18} />
          </span>
          <span className="doc-card-text">
            <span className="doc-card-title">{entry.title}</span>
            <span className="doc-card-meta">{props.snippet ?? activityLabel(entry)}</span>
          </span>
          {props.pinned ? <PinnedMark /> : null}
          {entry.memberCount > 1 ? <SharedMark /> : null}
        </div>
      </a>
      <div className="doc-card-menu">
        <DocMenu
          entry={entry}
          pinned={props.pinned}
          actions={props.actions}
          contextFor={card}
        />
      </div>
    </article>
  );
});

export const DocRow = memo(function DocRow(props: {
  readonly entry: HomeEntry;
  readonly snippet: string | null;
  readonly pinned: boolean;
  readonly actions: DocActions;
  /** The Project column, which the person can hide from the view menu. */
  readonly showProject: boolean;
}) {
  const { entry } = props;
  const folders = useOptionalFolders();
  const row = useRef<HTMLTableRowElement>(null);
  return (
    <tr
      ref={row}
      className="doc-row"
      onClick={open(entry.id)}
      {...folders?.dragProps("doc", entry.id)}
    >
      <td className="doc-row-title">
        <a href={docPath(entry.id)} onClick={open(entry.id)}>
          <DocIcon size={16} />
          <span className="doc-row-title-text">
            <span>{entry.title}</span>
            {props.snippet ? <span className="doc-row-snippet">{props.snippet}</span> : null}
          </span>
          {props.pinned ? <PinnedMark /> : null}
          {entry.memberCount > 1 ? <SharedMark /> : null}
        </a>
      </td>
      {props.showProject ? (
        <td>
          <span className="doc-row-project">
            {entry.project ? <ProjectBadge name={entry.project.name} /> : <NoProjectBadge />}
            <span>{entry.project?.name ?? "No project"}</span>
          </span>
        </td>
      ) : null}
      {folders ? <FolderCell kind="doc" id={entry.id} /> : null}
      <td className="doc-row-muted doc-col-opened">{entry.openedAt ? formatDay(entry.openedAt) : "Never"}</td>
      <td className="doc-row-muted">{formatDay(entry.updatedAt)}</td>
      <td className="doc-row-actions" onClick={(event) => event.stopPropagation()}>
        <DocMenu entry={entry} pinned={props.pinned} actions={props.actions} contextFor={row} />
      </td>
    </tr>
  );
});

/** The grid's first tile: a card-sized way to start a doc in the current project. */
export function NewDocCard(props: { readonly detail: string; readonly onCreate: () => void }) {
  return (
    <button type="button" className="doc-card doc-card-new" onClick={props.onCreate}>
      <span className="doc-card-paper doc-card-new-paper" aria-hidden="true">
        <PlusIcon size={46} />
      </span>
      <span className="doc-card-footer">
        <span className="doc-card-icon">
          <DocIcon size={18} />
        </span>
        <span className="doc-card-text">
          <span className="doc-card-title">New doc</span>
          <span className="doc-card-meta">{props.detail}</span>
        </span>
      </span>
    </button>
  );
}

export function NewDocRow(props: {
  readonly detail: string;
  readonly onCreate: () => void;
  readonly columns: number;
}) {
  return (
    <tr className="doc-row doc-row-new">
      <td className="doc-row-title" colSpan={props.columns}>
        <button type="button" onClick={props.onCreate}>
          <PlusIcon size={16} />
          <span>New doc</span>
          <span className="doc-row-muted">{props.detail}</span>
        </button>
      </td>
    </tr>
  );
}
