import lock from "../../designer.lock.json" with { type: "json" };
import * as Designs from "./designs.ts";
import type { ImageStore } from "./images.ts";
import type { DesignBridgeAnswer } from "./designBridge.ts";

export interface ClosedBatch {
  designId: string;
  userId: string;
  writes: boolean[];
  calls: Array<{ name: string; args: Record<string, unknown> }>;
}

type Answer = Extract<DesignBridgeAnswer, { kind: "answer" }>;
export type ClosedResult =
  | { error: "editor_changed" | "version_conflict" | "runner_failed" | "access_changed" }
  | { answers: Answer[]; version: number; pictureVersion: number | null };

export function designRenderer(url: string, token: string) {
  return async (input: FormData) => {
    const endpoint = new URL(url);
    if (endpoint.protocol !== "https:" && endpoint.hostname !== "127.0.0.1")
      throw Error("HTTPS required");
    const response = await fetch(endpoint, {
      method: "POST",
      redirect: "manual",
      headers: { Authorization: "Bearer " + token, "X-Designer-Version": lock.version },
      body: input,
      signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok) throw Error("Design runner unavailable");
    return response.formData();
  };
}

// Rendering is speculative. Only the room can publish, after checking that no
// browser arrived during rendering. D1 still arbitrates competing version saves.
export async function closedDesignBatch(
  input: ClosedBatch,
  deps: {
    db: D1Database;
    images: ImageStore;
    render: (body: FormData) => Promise<FormData>;
    commit: (save: () => Promise<ClosedResult>) => Promise<ClosedResult>;
  },
): Promise<ClosedResult> {
  const { designId, userId, writes, calls } = input;
  const changes = writes.some(Boolean);
  const access = { designId, userId, need: changes ? ("edit" as const) : ("view" as const) };
  const { design } = await Designs.requireDesign(deps.db, access);
  const body = new FormData();
  body.set("calls", JSON.stringify(calls));
  if (design.version) {
    const file = await Designs.readDesignFig(deps.db, deps.images, {
      designId,
      version: design.version,
    });
    if (!file || !file.bytes) return { error: "runner_failed" };
    const blob = await new Response(file.body).blob();
    if (blob.size !== file.bytes) return { error: "runner_failed" };
    body.set("fig", blob, "input.fig");
  }
  const output = await deps.render(body);
  const answers: Answer[] = JSON.parse(String(output.get("answers")));
  const failed = (a: Answer) => !a.ok || (a.result as { error?: unknown } | null)?.error !== undefined;
  if (
    !Array.isArray(answers) ||
    !answers.length ||
    answers.length > calls.length ||
    answers.some(
      (a, i) =>
        a.kind !== "answer" || typeof a.ok !== "boolean" || (failed(a) && i !== answers.length - 1),
    ) ||
    (answers.length < calls.length && !failed(answers[answers.length - 1]!))
  ) {
    return { error: "runner_failed" };
  }
  const fig = output.get("fig");
  const png = output.get("png");
  return deps.commit(async () => {
    try {
      const current = await Designs.requireDesign(deps.db, access);
      if (current.design.version !== design.version) return { error: "version_conflict" };
      // An empty flush cannot confirm a successful document mutation.
      if (!answers.some((answer, i) => writes[i] && !failed(answer))) {
        return { answers, version: design.version, pictureVersion: design.pictureVersion };
      }
      if (!fig || typeof fig === "string" || typeof png === "string") return { error: "runner_failed" };
      const saved = await Designs.saveDesignVersion(deps.db, deps.images, {
        designId,
        baseVersion: design.version,
        createdBy: userId,
        now: Date.now(),
        fig: await fig.arrayBuffer(),
        png: png ? await png.arrayBuffer() : null,
      });
      return { answers, version: saved.design.version, pictureVersion: saved.design.pictureVersion };
    } catch (cause) {
      if (cause instanceof Designs.StaleDesignError) return { error: "version_conflict" };
      if (cause instanceof Designs.DesignForbiddenError) return { error: "access_changed" };
      return { error: "runner_failed" };
    }
  });
}
