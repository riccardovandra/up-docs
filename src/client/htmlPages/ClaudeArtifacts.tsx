import { ArtifactImport } from "./ArtifactImport.tsx";
import { useEffect, useState } from "react";
import { pagePath } from "../../shared/htmlPages.ts";
import { request } from "../api.ts";
import { formatDay } from "../home/homeLogic.ts";
import { navigate } from "../router.ts";
import { useRereadWhileVisible } from "./pageRefresh.ts";
import { PageIcon } from "./PageIcon.tsx";
import "./artifacts.css";

interface Artifact {
  readonly pageId: string;
  readonly account: string;
  readonly title: string;
  readonly url: string;
  readonly updatedAt: number;
  readonly version: number;
}

const label = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

export function ClaudeArtifacts({
  compact = false,
}: {
  readonly compact?: boolean;
}) {
  const [items, setItems] = useState<readonly Artifact[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const reload = () => setRefresh((n) => n + 1);
  useRereadWhileVisible(reload);
  useEffect(() => {
    const controller = new AbortController();
    request<{ artifacts: Artifact[] }>(
      "GET",
      "/api/claude-artifacts",
      undefined,
      controller.signal,
    ).then(
      ({ artifacts }) => {
        if (controller.signal.aborted) return;
        setItems(artifacts);
        setFailed(false);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [refresh]);
  if (compact) return items?.length ? <ArtifactShelf items={items} /> : null;
  return (
    <>
      {failed && (
        <p className="error" role="alert">
          Could not refresh Claude Artifacts.{" "}
          <button className="link-button" type="button" onClick={reload}>
            Try again
          </button>
        </p>
      )}
      {items ? (
        <ArtifactLibrary items={items} />
      ) : (
        !failed && <p className="home-empty">Loading Claude Artifacts…</p>
      )}
      <ArtifactImport onImported={reload} />
    </>
  );
}

function follow(event: React.MouseEvent<HTMLAnchorElement>) {
  event.stopPropagation();
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(event.currentTarget.pathname);
}

export function ArtifactShelf({
  items,
}: {
  readonly items: readonly Artifact[];
}) {
  return (
    <section className="artifact-shelf" aria-label="Claude Artifacts">
      <header>
        <h2>
          <a href="/artifacts" onClick={follow}>
            Claude Artifacts
          </a>
        </h2>
        <a href="/artifacts" onClick={follow}>
          View all {items.length} →
        </a>
      </header>
      <div>
        {items.slice(0, 3).map((item) => (
          <a key={item.pageId} href={pagePath(item.pageId)} onClick={follow}>
            <span className="artifact-mark">
              <PageIcon size={18} />
            </span>
            <span>
              <strong title={item.title}>{item.title}</strong>
              <small>
                {label(item.account)} · {formatDay(item.updatedAt)}
              </small>
            </span>
          </a>
        ))}
      </div>
    </section>
  );
}

export function ArtifactLibrary({
  items,
}: {
  readonly items: readonly Artifact[];
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const accounts = [...new Set(items.map((item) => item.account))].sort();
  const account = picked && accounts.includes(picked) ? picked : null;
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const shown = items.filter(
    (item) =>
      (!account || item.account === account) &&
      item.title.toLowerCase().includes(term),
  );
  if (!items.length)
    return (
      <p className="home-empty">
        No Claude Artifacts yet. Run <code>bun scripts/sync-artifacts.ts</code>{" "}
        locally with your accounts configured. Imported HTML pages appear here
        automatically.
      </p>
    );
  return (
    <section>
      <header className="artifact-heading">
        <h2>
          Claude Artifacts <small>{shown.length}</small>
        </h2>
        <input
          type="search"
          aria-label="Search artifacts"
          placeholder="Search artifacts"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </header>
      <div className="artifact-library">
        <aside aria-label="Claude Artifacts">
          <h3>Accounts</h3>
          {[null, ...accounts].map((name) => (
            <button
              type="button"
              key={name ?? ""}
              className="library-kind-option"
              aria-pressed={account === name}
              onClick={() => setPicked(name)}
            >
              <span>{name ? label(name) : "All accounts"}</span>
              <small>
                {name
                  ? items.filter((item) => item.account === name).length
                  : items.length}
              </small>
            </button>
          ))}
        </aside>
        {!shown.length ? (
          <p className="muted" role="status">
            No matching artifacts. Try another title or account.
          </p>
        ) : (
          <table className="doc-table">
            <thead>
              <tr>
                <th>Artifact</th>
                <th>Account</th>
                <th>Version</th>
                <th>Updated</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => {
                const path = pagePath(item.pageId);
                return (
                  <tr
                    className="doc-row"
                    key={item.pageId}
                    onClick={() => navigate(path)}
                  >
                    <td className="doc-row-title">
                      <a href={path} onClick={follow}>
                        <PageIcon size={16} />
                        <span className="doc-row-title-text">
                          <span>{item.title}</span>
                        </span>
                      </a>
                    </td>
                    <td>{label(item.account)}</td>
                    <td className="doc-row-muted">v{item.version}</td>
                    <td className="doc-row-muted">
                      {formatDay(item.updatedAt)}
                    </td>
                    <td onClick={(event) => event.stopPropagation()}>
                      <a
                        className="link-button"
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open in Claude
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
