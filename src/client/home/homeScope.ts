// The project the home page shows, remembered on this device: separately
// standalone and inside T3 Code, where a pick holds only for that project.

import { titleProjectKey } from "../../shared/embed.ts";
import { isEmbedded } from "../embedBridge.ts";
import type { useEmbedProject } from "../embedContext.ts";
import { navigate } from "../router.ts";
import type { ProjectScope } from "./homeLogic.ts";

type EmbedProject = ReturnType<typeof useEmbedProject>;

export const homeScopeKey = (embedded: boolean) =>
  `docs-cloud.home.project.${embedded ? "embedded" : "standalone"}`;

export const embedProjectKey = (project: EmbedProject): string | null =>
  project === null ? null : (project.key ?? titleProjectKey(project.name));

export function rememberHomeScope(embedKey: string | null, scope: ProjectScope): void {
  try {
    window.localStorage.setItem(homeScopeKey(isEmbedded()), JSON.stringify({ embedKey, scope }));
  } catch {
    // Remembering is a convenience.
  }
}

/** Goes to the home page showing one project's docs. */
export function openProjectDocs(projectKey: string, embedProject: EmbedProject): void {
  rememberHomeScope(embedProjectKey(embedProject), { kind: "project", key: projectKey });
  navigate("/");
}
