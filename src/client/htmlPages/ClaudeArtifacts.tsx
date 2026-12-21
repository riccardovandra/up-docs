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

export function ClaudeArtifacts() {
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
  return (
    <>
      <ArtifactImport onImported={reload} />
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
    </>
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
  const shown = account
    ? items.filter((item) => item.account === account)
    : items;
  if (!items.length)
    return (
      <p className="home-empty">
        No Claude Artifacts yet. Run <code>bun scripts/sync-artifacts.ts</code>{" "}
        locally with your accounts configured. Imported HTML pages appear here
        automatically.
      </p>
    );
  return (
    <div className="artifact-library">
      <aside aria-label="Claude Artifacts">
        <h2>Claude Artifacts</h2>
        {[null, ...accounts].map((name) => (
          <button
            type="button"
            key={name ?? ""}
            className="library-kind-option"
            aria-pressed={account === name}
            onClick={() => setPicked(name)}
          >
            {name ? label(name) : "All accounts"}
          </button>
        ))}
      </aside>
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
                  <a
                    href={path}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (
                        event.metaKey ||
                        event.ctrlKey ||
                        event.shiftKey ||
                        event.altKey
                      )
                        return;
                      event.preventDefault();
                      navigate(path);
                    }}
                  >
                    <PageIcon size={16} />
                    <span className="doc-row-title-text">
                      <span>{item.title}</span>
                    </span>
                  </a>
                </td>
                <td>{label(item.account)}</td>
                <td className="doc-row-muted">v{item.version}</td>
                <td className="doc-row-muted">{formatDay(item.updatedAt)}</td>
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
    </div>
  );
}
