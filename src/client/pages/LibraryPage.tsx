import { useCallback, useEffect, useMemo, useState } from "react";

import { isAdmin } from "../../shared/access.ts";
import {
  SEARCH_MAX_QUERY,
  SEARCH_MIN_QUERY,
  type HomeLibrary,
  type SearchHit,
} from "../../shared/home.ts";
import { DOC_STATUS_LABEL, DOC_STATUSES, type DocStatus } from "../../shared/protocol.ts";
import { api } from "../api.ts";
import { isEmbedded } from "../embedBridge.ts";
import { useEmbedProject } from "../embedContext.ts";
import {
  DocCard,
  DocRow,
  NewDocCard,
  NewDocRow,
  type DocActions,
  type MoveTarget,
} from "../home/DocCard.tsx";
import {
  ALL_PROJECTS,
  filterEntries,
  HOME_SORTS,
  homeEntries,
  NO_PROJECT,
  parsePins,
  parseStoredScope,
  pinnedFirst,
  restoreScope,
  sameScope,
  searchEntries,
  sortEntries,
  togglePin,
  type HomeEntry,
  type HomeSort,
  type HomeTab,
  type HomeView,
  type ProjectScope,
} from "../home/homeLogic.ts";
import {
  CloseIcon,
  FilterIcon,
  PlusIcon,
  SearchIcon,
  SortIcon,
} from "../home/icons.tsx";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "../home/Menu.tsx";
import { embedProjectKey, homeScopeKey, rememberHomeScope } from "../home/homeScope.ts";
import { DocTabs } from "../home/DocTabs.tsx";
import { AccountMenu } from "../home/AccountMenu.tsx";
import { TitleDialog } from "../home/TitleDialog.tsx";
import { useLocalFilesAvailable } from "../local/hostClient.ts";
import { LocalFilesSection } from "../local/LocalFilesSection.tsx";
import {
  NoProjectBadge,
  ProjectBadge,
  ProjectSwitcher,
  scopeName,
  type SwitcherProject,
} from "../home/ProjectSwitcher.tsx";
import { useMe } from "../me.ts";
import { docPath, navigate } from "../router.ts";
import { canonicalDocUrl } from "../share/ShareDialog.tsx";
import { copyText } from "../copyText.ts";
import { DiagramsView, LibraryKindSwitch, type LibraryKind } from "../diagrams/DiagramsView.tsx";
import {
  FolderCards,
  FolderHead,
  FolderHeaderCell,
  FolderLayout,
  FolderRows,
  ViewMenu,
} from "../home/folders/FolderUi.tsx";
import {
  FolderProvider,
  RegisterFolderItems,
  WithFolders,
  type FolderItem,
} from "../home/folders/folderState.tsx";
import { SheetsView } from "../sheets/SheetsView.tsx";
import { ClaudeArtifacts, useClaudeArtifacts } from "../htmlPages/ClaudeArtifacts.tsx";
import { PagesView } from "../htmlPages/PagesView.tsx";
import { PlansView } from "../plans/PlansView.tsx";
import { DesignsView } from "../designs/DesignsView.tsx";
import "../home/home.css";

const SEARCH_DEBOUNCE_MS = 250;
const VIEW_KEY = "docs-cloud.home.view";
const SORT_KEY = "docs-cloud.home.sort";
/** Whether the list view shows the Project column; on unless hidden on this device. */
const PROJECT_COLUMN_KEY = "docs-cloud.home.list.project-column";

/** Pins stay on this device: never sent to the server or synced. */
const PINS_KEY = "docs-cloud.home.pins";

// Storage can be unavailable (privacy modes, some embeds); the page then just forgets.
function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Remembering is a convenience.
  }
}

const isSort = (value: string | null): value is HomeSort =>
  HOME_SORTS.some((sort) => sort.id === value);

/** The group picker's "every group" choice; otherwise a group's name, or null for none. */
const ALL_GROUPS = "\u0000all";

export function LibraryPage(props: { readonly kind?: LibraryKind }) {
  const me = useMe();
  const userId = me?.user.id ?? "";
  const admin = isAdmin(userId);
  const embedProject = useEmbedProject();
  const embedded = isEmbedded();
  const embedKey = embedProjectKey(embedProject);
  const localFiles = useLocalFilesAvailable() === true;
  // An app that locks the frame keeps it in its project: no switcher, no other projects.
  const locked = embedProject?.locked === true && embedKey !== null;
  const showArtifacts = admin && !locked;
  const kind = props.kind === "artifacts" && !showArtifacts ? "docs" : (props.kind ?? "docs");
  const artifacts = useClaudeArtifacts(showArtifacts && (kind === "docs" || kind === "artifacts"));
  /** The group shown: ALL_GROUPS, a group's name, or null for docs in no group. */
  const [groupPick, setGroupPick] = useState<string | null>(ALL_GROUPS);

  const [library, setLibrary] = useState<HomeLibrary | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<HomeTab>("all");
  const [sort, setSort] = useState<HomeSort>(() => {
    const stored = readStorage(SORT_KEY);
    return isSort(stored) ? stored : "opened";
  });
  const [view, setView] = useState<HomeView>(() =>
    readStorage(VIEW_KEY) === "list" ? "list" : "grid",
  );
  const [showProject, setShowProject] = useState(
    () => readStorage(PROJECT_COLUMN_KEY) !== "hidden",
  );
  const [pins, setPins] = useState(() => parsePins(readStorage(PINS_KEY)));
  const [statuses, setStatuses] = useState<ReadonlySet<DocStatus>>(() => new Set());
  // A pick holds only while the panel stays on the project it was made in.
  const [picked, setPicked] = useState<{
    readonly embedKey: string | null;
    readonly scope: ProjectScope;
  } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [serverHits, setServerHits] = useState<{
    readonly query: string;
    readonly hits: ReadonlyArray<SearchHit>;
  } | null>(null);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<HomeEntry | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setLibrary(await api.library());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const trimmedQuery = query.trim();
  useEffect(() => {
    if (trimmedQuery.length < SEARCH_MIN_QUERY || trimmedQuery.length > SEARCH_MAX_QUERY) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api.search(trimmedQuery, controller.signal).then(
        ({ hits }) => setServerHits({ query: trimmedQuery, hits }),
        () => undefined,
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedQuery]);

  const entries = useMemo(() => (library ? homeEntries(library) : []), [library]);

  const projects = useMemo((): ReadonlyArray<SwitcherProject> => {
    const listed = (library?.projects ?? []).map(({ key, name }) => ({ key, name }));
    // Inside T3 Code its project is always offered, even before it has docs here.
    if (embedProject && embedKey && !listed.some((project) => project.key === embedKey)) {
      listed.push({ key: embedKey, name: embedProject.name });
    }
    return listed.toSorted((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
    );
  }, [library, embedProject, embedKey]);

  const scope = useMemo((): ProjectScope => {
    if (locked && embedKey) return { kind: "project", key: embedKey };
    if (picked && picked.embedKey === embedKey) return picked.scope;
    return restoreScope({
      stored: parseStoredScope(readStorage(homeScopeKey(embedded))),
      embedKey,
      projectKeys: new Set(projects.map((project) => project.key)),
    });
  }, [locked, picked, embedKey, embedded, projects]);

  const chooseScope = useCallback(
    (next: ProjectScope) => {
      setPicked({ embedKey, scope: next });
      rememberHomeScope(embedKey, next);
    },
    [embedKey],
  );

  const chooseSort = (next: HomeSort) => {
    setSort(next);
    writeStorage(SORT_KEY, next);
  };
  const chooseView = (next: HomeView) => {
    setView(next);
    writeStorage(VIEW_KEY, next);
  };
  const toggleProjectColumn = () => {
    const next = !showProject;
    setShowProject(next);
    writeStorage(PROJECT_COLUMN_KEY, next ? "shown" : "hidden");
  };
  const toggleStatus = (status: DocStatus) =>
    setStatuses((current) => {
      const next = new Set(current);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });

  const pinned = useMemo(() => new Set(pins), [pins]);
  const inScope = useMemo(
    () => filterEntries(entries, { tab, userId, scope, statuses }),
    [entries, tab, userId, scope, statuses],
  );
  // The parent's groups in its order, then any other group a doc carries, so none is hidden.
  const groups = useMemo((): ReadonlyArray<string> => {
    if (!locked) return [];
    const named = embedProject?.groups ?? [];
    const extra = inScope
      .map((entry) => entry.group)
      .filter((group): group is string => group !== null && !named.includes(group));
    return [...named, ...new Set(extra)];
  }, [locked, embedProject, inScope]);
  const ungrouped = locked && inScope.some((entry) => entry.group === null);
  const visible = useMemo(
    () =>
      pinnedFirst(
        sortEntries(
          locked && groupPick !== ALL_GROUPS
            ? inScope.filter((entry) => entry.group === groupPick)
            : inScope,
          sort,
        ),
        pinned,
      ),
    [inScope, locked, groupPick, sort, pinned],
  );
  const folderItems = useMemo(
    (): ReadonlyArray<FolderItem> => visible.map(({ id, title }) => ({ id, title })),
    [visible],
  );
  const hits = serverHits?.query === trimmedQuery ? serverHits.hits : [];
  const results = useMemo(
    () => searchEntries(visible, trimmedQuery, hits),
    [visible, trimmedQuery, hits],
  );

  const moveTargets = useMemo(
    (): ReadonlyArray<MoveTarget> =>
      (library?.projects ?? []).map(({ id, key, name }) => ({ id, key, name })),
    [library],
  );
  const actions = useMemo(
    (): DocActions => ({
      moveTargets,
      onMove: (entry: HomeEntry, projectId: string | null) => {
        void api.moveDoc(entry.id, projectId).then(reload, reload);
      },
      onCopyLink: (entry: HomeEntry) =>
        // Same wording as the doc page's Copy link.
        void copyText(canonicalDocUrl(entry.id)).then((copied) =>
          setNotice(
            copied
              ? "Link copied. Only people the doc is shared with can open it."
              : "Could not copy the link.",
          ),
        ),
      onRename: setRenaming,
      onDelete: (entry: HomeEntry) => {
        // Same wording as the doc page's Delete.
        if (
          !window.confirm(
            `Delete "${entry.title}" for everyone? Its tabs, comments and images go too.`,
          )
        ) {
          return;
        }
        void api.deleteDoc(entry.id).then(reload, reload);
      },
      onTogglePin: (entry: HomeEntry) =>
        setPins((current) => {
          const next = togglePin(current, entry.id);
          writeStorage(PINS_KEY, JSON.stringify(next));
          return next;
        }),
      ...(locked
        ? {
            groups,
            onGroup: (entry: HomeEntry, group: string | null) => {
              void api.setDocGroup(entry.id, group).then(reload, reload);
            },
          }
        : {}),
    }),
    [moveTargets, reload, locked, groups],
  );

  const scopeProject =
    scope.kind === "project"
      ? library?.projects.find((candidate) => candidate.key === scope.key)
      : undefined;
  // Only the admin creates projects, so others start docs outside a project T3 Code has not synced.
  const createsProject =
    scopeProject === undefined &&
    admin &&
    embedProject !== null &&
    scope.kind === "project" &&
    scope.key === embedKey;

  /** The project a new doc or diagram is filed in: the one in scope, created first if need be. */
  const createInProject = async (): Promise<string | null> => {
    if (createsProject && embedProject && embedKey) {
      return (await api.createProject(embedProject.name, embedKey)).project.id;
    }
    return scopeProject?.id ?? null;
  };

  /** Creates a doc in the project in scope and, when one is shown, files it in a folder. */
  const createDoc = async (
    title: string,
    file: ((docId: string) => Promise<void>) | null,
  ) => {
    const projectId = await createInProject();
    const group = locked && groupPick !== ALL_GROUPS ? groupPick : null;
    const created = await api.createDoc(projectId, title, group);
    if (file && projectId !== null) await file(created.doc.id);
    navigate(docPath(created.doc.id));
  };

  const closeSearch = () => {
    setQuery("");
    setSearchOpen(false);
  };

  if (failed && !library) {
    return (
      <main className="home">
        <p className="error">Could not load your docs.</p>
        <button type="button" className="button secondary" onClick={() => void reload()}>
          Try again
        </button>
      </main>
    );
  }
  if (!library) return null;

  const scopeLabel = scopeName(scope, projects);
  const inGroup = locked && groupPick !== ALL_GROUPS && groupPick !== null ? groupPick : null;
  const createIn =
    scopeProject || createsProject
      ? inGroup
        ? `${scopeLabel}, ${inGroup}`
        : scopeLabel
      : "No project";
  const startDoc = () => setCreating(true);
  const filtering = statuses.size > 0;
  const titleRow = (
    <div className="home-title-row">
      <h1 className="home-title">{locked ? (embedProject?.name ?? "UP Docs") : "UP Docs"}</h1>
      {locked || kind === "artifacts" ? null : <ProjectSwitcher scope={scope} projects={projects} onChange={chooseScope} />}
      <LibraryKindSwitch kind={kind === "artifacts" ? "docs" : kind} />
      <AccountMenu />
    </div>
  );

  const docTabs = (
    <DocTabs
      tab={kind === "artifacts" ? "artifacts" : tab}
      showArtifacts={showArtifacts}
      count={artifacts.items?.length}
      onSelect={(next) => {
        if (next === "artifacts") navigate("/artifacts");
        else {
          setTab(next);
          if (kind === "artifacts") navigate("/");
        }
      }}
    />
  );

  if (kind === "artifacts") {
    return (
      <main className="home">
        {titleRow}
        <div className="home-toolbar">{docTabs}</div>
        <ClaudeArtifacts {...artifacts} />
      </main>
    );
  }

  const folderKind =
    kind === "docs" ? "doc" : kind === "diagrams" ? "diagram" : kind === "pages" ? "page" : "sheet";
  const body =
    kind === "designs" ? (
      <DesignsView
        scope={scope}
        scopeLabel={scope.kind === "all" ? null : scopeLabel}
        projects={library.projects}
        createIn={scopeProject || createsProject ? scopeLabel : "No project"}
        resolveProjectId={createInProject}
      />
    ) : kind === "plans" ? (
      <PlansView
        scope={scope}
        scopeLabel={scope.kind === "all" ? null : scopeLabel}
        projects={library.projects}
        createIn={scopeProject || createsProject ? scopeLabel : "No project"}
        resolveProjectId={createInProject}
        {...(locked
          ? {}
          : {
              onOpenProject: (key: string) => {
                chooseScope({ kind: "project", key });
                navigate("/");
              },
            })}
      />
    ) : kind === "pages" ? (
      <PagesView
        scope={scope}
        scopeLabel={scope.kind === "all" ? null : scopeLabel}
        projects={library.projects}
        createIn={scopeProject || createsProject ? scopeLabel : "No project"}
        resolveProjectId={createInProject}
      />
    ) : kind === "sheets" ? (
      <SheetsView
        scope={scope}
        scopeLabel={scope.kind === "all" ? null : scopeLabel}
        projects={library.projects}
        createIn={scopeProject || createsProject ? scopeLabel : "No project"}
        resolveProjectId={createInProject}
      />
    ) : kind === "diagrams" ? (
      <DiagramsView
        scope={scope}
        scopeLabel={scope.kind === "all" ? null : scopeLabel}
        projects={library.projects}
        createIn={scopeProject || createsProject ? scopeLabel : "No project"}
        resolveProjectId={createInProject}
      />
    ) : (
      <WithFolders>
        {(folders) => {
          const shown = results.filter(({ entry }) => folders.shows("doc", entry.id));
          const createHere =
            folders.at && folders.canManage ? `${createIn} / ${folders.at.name}` : createIn;
          // Title, Opened, Edited and actions, plus the optional Project and Folder.
          const columns = 4 + (showProject ? 1 : 0) + (folders.active ? 1 : 0);
          return (
            <>
              <RegisterFolderItems kind="doc" items={folderItems} />
            {notice ? (
              <div className="notice" role="status">
                {notice}
                <button type="button" className="link-button" onClick={() => setNotice(null)}>
                  Dismiss
                </button>
              </div>
            ) : null}

            <div className="home-toolbar">
              {docTabs}
              <div className="home-controls">
                {searchOpen ? (
                  <div className="home-search">
                    <SearchIcon size={16} />
                    <input
                      autoFocus
                      type="search"
                      aria-label="Search docs"
                      placeholder="Search docs"
                      maxLength={SEARCH_MAX_QUERY}
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") closeSearch();
                      }}
                      onBlur={() => {
                        if (!query) setSearchOpen(false);
                      }}
                    />
                    <button
                      type="button"
                      className="home-search-clear"
                      aria-label="Close search"
                      onClick={closeSearch}
                    >
                      <CloseIcon size={14} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="home-icon-button"
                    aria-label="Search"
                    onClick={() => setSearchOpen(true)}
                  >
                    <SearchIcon />
                  </button>
                )}
                <Menu label="Sort" trigger={<SortIcon />}>
                  {(close) => (
                    <>
                      <MenuLabel>Sort by</MenuLabel>
                      {HOME_SORTS.map((item) => (
                        <MenuItem
                          key={item.id}
                          kind="radio"
                          checked={sort === item.id}
                          onSelect={() => {
                            chooseSort(item.id);
                            close();
                          }}
                        >
                          {item.label}
                        </MenuItem>
                      ))}
                    </>
                  )}
                </Menu>
                <ViewMenu
                  view={view}
                  onView={chooseView}
                  projectColumn={{ shown: showProject, onToggle: toggleProjectColumn }}
                />
                <Menu
                  label="Filter"
                  triggerClassName={`home-icon-button${filtering ? " active" : ""}`}
                  trigger={<FilterIcon />}
                >
                  {() => (
                    <>
                      <MenuLabel>Status</MenuLabel>
                      {DOC_STATUSES.map((status) => (
                        <MenuItem
                          key={status}
                          kind="checkbox"
                          checked={statuses.has(status)}
                          onSelect={() => toggleStatus(status)}
                        >
                          {DOC_STATUS_LABEL[status]}
                        </MenuItem>
                      ))}
                      {locked ? null : (
                        <>
                          <MenuSeparator />
                          <MenuLabel>Project</MenuLabel>
                      <MenuItem
                        kind="radio"
                        checked={sameScope(scope, ALL_PROJECTS)}
                        onSelect={() => chooseScope(ALL_PROJECTS)}
                      >
                        All projects
                      </MenuItem>
                      <div className="home-menu-scroll">
                        {projects.map((project) => {
                          const option: ProjectScope = { kind: "project", key: project.key };
                          return (
                            <MenuItem
                              key={project.key}
                              kind="radio"
                              checked={sameScope(scope, option)}
                              icon={<ProjectBadge name={project.name} />}
                              onSelect={() => chooseScope(option)}
                            >
                              {project.name}
                            </MenuItem>
                          );
                        })}
                      </div>
                      <MenuItem
                        kind="radio"
                        checked={sameScope(scope, NO_PROJECT)}
                        icon={<NoProjectBadge />}
                        onSelect={() => chooseScope(NO_PROJECT)}
                      >
                        No project
                      </MenuItem>
                        </>
                      )}
                      {filtering || (!locked && scope.kind !== "all") ? (
                        <>
                          <MenuSeparator />
                          <MenuItem
                            onSelect={() => {
                              setStatuses(new Set());
                              chooseScope(ALL_PROJECTS);
                            }}
                          >
                            Clear filters
                          </MenuItem>
                        </>
                      ) : null}
                    </>
                  )}
                </Menu>
                <button
                  type="button"
                  className="home-icon-button"
                  aria-label="New doc"
                  onClick={startDoc}
                >
                  <PlusIcon />
                </button>
              </div>
            </div>

            {locked && (groups.length > 0 || ungrouped) ? (
              <div className="home-tabs home-groups" role="tablist" aria-label="Groups">
                {[ALL_GROUPS, ...groups, ...(ungrouped ? [null] : [])].map((group) => (
                  <button
                    key={group ?? ""}
                    type="button"
                    role="tab"
                    aria-selected={groupPick === group}
                    className="home-tab"
                    onClick={() => setGroupPick(group)}
                  >
                    {group === ALL_GROUPS ? "All" : (group ?? "No group")}
                  </button>
                ))}
              </div>
            ) : null}

            <FolderHead kind="doc" count={shown.length} />

            {view === "grid" ? (
              <div className={folders.grid.className} style={folders.grid.style}>
                <NewDocCard detail={`In ${createHere}`} onCreate={startDoc} />
                <FolderCards kind="doc" />
                {shown.map(({ entry, snippet }) => (
                  <DocCard
                    key={entry.id}
                    entry={entry}
                    snippet={snippet}
                    pinned={pinned.has(entry.id)}
                    actions={actions}
                  />
                ))}
              </div>
            ) : (
              <table className="doc-table docs-table">
                <thead>
                  <tr>
                    <th>Title</th>
                    {showProject ? <th>Project</th> : null}
                    <FolderHeaderCell />
                    <th className="doc-col-opened">Opened</th>
                    <th>Edited</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  <NewDocRow detail={`In ${createHere}`} onCreate={startDoc} columns={columns} />
                  <FolderRows kind="doc" columns={columns} />
                  {shown.map(({ entry, snippet }) => (
                    <DocRow
                      key={entry.id}
                      entry={entry}
                      snippet={snippet}
                      pinned={pinned.has(entry.id)}
                      actions={actions}
                      showProject={showProject}
                    />
                  ))}
                </tbody>
              </table>
            )}

            {shown.length === 0 && !(folders.at && folders.subfolders.length > 0) ? (
              <EmptyState
                query={trimmedQuery}
                tab={tab}
                scopeLabel={folders.at?.name ?? (scope.kind === "all" ? null : scopeLabel)}
                filtering={filtering}
                libraryEmpty={entries.length === 0}
                admin={admin}
              />
            ) : null}

            {localFiles ? <LocalFilesSection query={trimmedQuery} /> : null}

            {creating ? (
              <TitleDialog
                heading="New doc"
                detail={`In ${createHere}`}
                initial=""
                submitLabel="Create"
                onSubmit={(title) => {
                  const target = folders.canManage ? (folders.at?.id ?? null) : null;
                  return createDoc(
                    title,
                    target === null ? null : (docId) => folders.place("doc", docId, target),
                  );
                }}
                onClose={() => setCreating(false)}
              />
            ) : null}
            {renaming ? (
              <TitleDialog
                heading="Rename doc"
                detail={null}
                initial={renaming.title}
                submitLabel="Rename"
                onSubmit={async (title) => {
                  if (title !== renaming.title) await api.renameDoc(renaming.id, title);
                  await reload();
                }}
                onClose={() => setRenaming(null)}
              />
            ) : null}
            </>
          );
        }}
      </WithFolders>
    );

  return (
    <main className="home">
      {titleRow}
      <FolderProvider
        projectId={scopeProject?.id ?? null}
        projectName={scopeLabel}
        admin={admin}
      >
        {/* Designs and plans are not filed in folders (yet): no folder sidebar. */}
        {kind === "designs" || kind === "plans" ? body : <FolderLayout kind={folderKind}>{body}</FolderLayout>}
      </FolderProvider>
    </main>
  );
}

function EmptyState(props: {
  readonly query: string;
  readonly tab: HomeTab;
  readonly scopeLabel: string | null;
  readonly filtering: boolean;
  readonly libraryEmpty: boolean;
  readonly admin: boolean;
}) {
  let message: string;
  if (props.libraryEmpty) {
    message = props.admin
      ? "No docs yet. Start one with New doc."
      : "Nothing has been shared with you yet. Docs you create or are invited to show up here.";
  } else if (props.query) {
    message = `No docs match "${props.query}".`;
  } else if (props.filtering) {
    message = "No docs match these filters.";
  } else if (props.tab === "shared") {
    message = "Nothing has been shared with you here yet.";
  } else if (props.tab === "yours") {
    message = "You have not created any docs here yet.";
  } else {
    message = props.scopeLabel ? `No docs in ${props.scopeLabel} yet.` : "No docs yet.";
  }
  return <p className="home-empty">{message}</p>;
}
