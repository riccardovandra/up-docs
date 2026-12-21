import { HOME_TABS, type HomeTab } from "./homeLogic.ts";

type DocTab = HomeTab | "artifacts";

export function DocTabs(props: {
  readonly tab: DocTab;
  readonly showArtifacts: boolean;
  readonly count: number | undefined;
  readonly onSelect: (tab: DocTab) => void;
}) {
  return (
    <div className="home-tabs" role="tablist" aria-label="Docs">
      {HOME_TABS.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={props.tab === item.id}
          className="home-tab"
          onClick={() => props.onSelect(item.id)}
        >
          {item.label}
        </button>
      ))}
      {props.showArtifacts && (
        <button
          type="button"
          role="tab"
          className="home-tab artifact-tab"
          aria-selected={props.tab === "artifacts"}
          onClick={() => props.onSelect("artifacts")}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          >
            <path d="M8 1v14M1 8h14M3 3l10 10M13 3 3 13" />
          </svg>
          Artifacts
          {props.count !== undefined && <span>{props.count}</span>}
        </button>
      )}
    </div>
  );
}
