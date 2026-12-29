// An open plan: the version the server has, plus this page's changes that are
// not saved yet. A change shows at once, is sent in order, and is sent again
// until the server answers, so nothing typed offline is lost while the page is
// open. Changes from other people and agents arrive by asking for them.

import { canEdit } from "../../shared/access.ts";
import {
  applyPlanOps,
  PlanError,
  type PlanAuthor,
  type PlanContent,
  type PlanOp,
  type PlanUnchanged,
  type PlanView,
} from "../../shared/plans.ts";
import type { PlanWrite } from "./plansApi.ts";

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

export interface PlanTransport {
  readonly change: (changeId: string, ops: ReadonlyArray<PlanOp>) => Promise<PlanWrite>;
  readonly undo: (revision: number) => Promise<PlanWrite>;
  /** Throws when it cannot be read; `gone` when it is not there anymore. */
  readonly since: (revision: number) => Promise<{ readonly plan: PlanView } | PlanUnchanged | "gone">;
}

export interface PlanState {
  /** The plan as the server has it. */
  readonly plan: PlanView;
  /** What the page shows: the plan with this page's unsaved changes. */
  readonly content: PlanContent;
  /** "retrying": the last try did not go through and another is on its way. */
  readonly saving: "saved" | "saving" | "retrying";
  readonly notice: string | null;
  readonly gone: boolean;
}

type Pending =
  | { readonly kind: "change"; readonly id: string; readonly ops: ReadonlyArray<PlanOp> }
  | { readonly kind: "undo" };

export class PlanSync {
  #state: PlanState;
  #pending: ReadonlyArray<Pending> = [];
  #sending = false;
  #failures = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #closed = false;
  readonly #listeners = new Set<() => void>();
  readonly #transport: PlanTransport;
  readonly #me: PlanAuthor;
  readonly #now: () => number;

  constructor(
    plan: PlanView,
    options: {
      readonly transport: PlanTransport;
      readonly me: PlanAuthor;
      readonly now?: () => number;
    },
  ) {
    this.#state = { plan, content: plan.content, saving: "saved", notice: null, gone: false };
    this.#transport = options.transport;
    this.#me = options.me;
    this.#now = options.now ?? Date.now;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly state = (): PlanState => this.#state;

  /** Whether leaving now would lose something. */
  get unsaved(): boolean {
    return this.#pending.length > 0 && !this.#state.gone;
  }

  /** Shows a change and saves it. Returns whether the plan allows it. */
  readonly change = (ops: ReadonlyArray<PlanOp>): boolean => {
    let content: PlanContent;
    try {
      content = this.#apply(this.#state.content, ops);
    } catch (cause) {
      if (!(cause instanceof PlanError)) throw cause;
      this.#set({ notice: cause.message });
      return false;
    }
    this.#pending = [...this.#pending, { kind: "change", id: crypto.randomUUID(), ops }];
    this.#set({ content, notice: null });
    void this.#send();
    return true;
  };

  /** Takes back the latest change, once everything before it is saved. */
  readonly undo = (): void => {
    if (this.#pending.some((entry) => entry.kind === "undo")) return;
    this.#pending = [...this.#pending, { kind: "undo" }];
    this.#set({ notice: null });
    void this.#send();
  };

  readonly dismiss = (): void => this.#set({ notice: null });

  /** Takes a version from another call, such as a rename. */
  readonly receive = (plan: PlanView): void => {
    if (plan.revision >= this.#state.plan.revision) this.#set({ plan });
  };

  /** Asks for changes made elsewhere. A failed ask is left for the next one. */
  readonly refresh = async (): Promise<void> => {
    if (this.#sending || this.#state.gone) return;
    try {
      const reply = await this.#transport.since(this.#state.plan.revision);
      if (reply === "gone") this.#set({ gone: true });
      else if ("plan" in reply) this.receive(reply.plan);
      else if (reply.role !== this.#state.plan.role) {
        this.#set({ plan: { ...this.#state.plan, role: reply.role } });
      }
    } catch {
      // Offline, perhaps.
    }
  };

  /** Tries now rather than at the next retry, e.g. when the network is back. */
  readonly retryNow = (): void => {
    if (this.#pending.length > 0) void this.#send();
  };

  /** The page is leaving the plan; what is pending is still sent. */
  readonly close = (): void => {
    this.#closed = true;
    this.#listeners.clear();
  };

  #apply(content: PlanContent, ops: ReadonlyArray<PlanOp>): PlanContent {
    return applyPlanOps(content, ops, {
      author: this.#me,
      now: this.#now(),
      canEdit: canEdit(this.#state.plan.role),
    });
  }

  /** The server's plan with the pending changes that still apply to it. */
  #withPending(plan: PlanView): PlanContent {
    let content = plan.content;
    for (const entry of this.#pending) {
      if (entry.kind === "undo") continue;
      try {
        content = this.#apply(content, entry.ops);
      } catch {
        // Already in this version, or no longer possible; the server decides.
      }
    }
    return content;
  }

  #set(next: Partial<PlanState>): void {
    const saving =
      this.#pending.length === 0 ? "saved" : this.#failures > 0 ? "retrying" : "saving";
    const merged = { ...this.#state, ...next, saving } as const;
    this.#state = next.plan ? { ...merged, content: this.#withPending(next.plan) } : merged;
    for (const listener of this.#listeners) listener();
  }

  async #send(): Promise<void> {
    if (this.#sending) return;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#sending = true;
    let again = false;
    try {
      for (let first = this.#pending[0]; first; first = this.#pending[0]) {
        const reply =
          first.kind === "change"
            ? await this.#transport.change(first.id, first.ops)
            : await this.#transport.undo(this.#state.plan.revision);
        if (reply.kind === "failed") {
          this.#failures += 1;
          again = !this.#closed || this.#failures < 5;
          this.#set({});
          break;
        }
        const retried = this.#failures > 0;
        this.#failures = 0;
        this.#pending = reply.kind === "gone" ? [] : this.#pending.slice(1);
        if (reply.kind === "applied") this.#set({ plan: reply.plan });
        else if (reply.kind === "gone") this.#set({ gone: true });
        else {
          // A repeated undo is refused when the first one did go through.
          const notice =
            first.kind === "change"
              ? `Not saved: ${reply.message ?? "the plan did not take this change."}`
              : retried
                ? null
                : "The plan changed in the meantime, so nothing was undone.";
          this.#set({ plan: await this.#latest(), notice });
        }
      }
    } finally {
      this.#sending = false;
    }
    if (again) {
      const wait = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** (this.#failures - 1));
      this.#timer = setTimeout(() => void this.#send(), wait);
    }
  }

  async #latest(): Promise<PlanView> {
    try {
      // A refusal can follow a role change, which "unchanged" would not carry.
      const reply = await this.#transport.since(-1);
      if (reply !== "gone" && "plan" in reply) return reply.plan;
    } catch {
      // The next refresh asks again.
    }
    return this.#state.plan;
  }
}
