import type { DesignRoom } from "./designRoom.ts";
import type { DocRoom } from "./docRoom.ts";
import type { SheetRoom } from "./sheetRoom.ts";

export interface Env {
  readonly DB: D1Database;
  readonly DOC_ROOM: DurableObjectNamespace<DocRoom>;
  readonly SHEET_ROOM: DurableObjectNamespace<SheetRoom>;
  /** One per design: the open editor's agent socket (designRoom.ts). */
  readonly DESIGN_ROOM: DurableObjectNamespace<DesignRoom>;
  readonly ASSETS: Fetcher;
  /**
   * Doc images, keyed `images/<docId>/<uuid>.<ext>`, and uploaded videos, keyed
   * `videos/<docId>/<uuid>.<ext>`. Unset: images are stored in D1 and uploading a video is refused.
   */
  readonly IMAGES?: R2Bucket;
  /** Comma-separated; every address signs in as the one admin user, who owns all pre-sharing data. */
  readonly OWNER_EMAILS?: string;
  /** Sender of every email, such as `UP Docs <docs@example.com>`. Unset means no email. */
  readonly EMAIL_FROM?: string;
  /** Where the app is served, such as `https://docs.example.com`. Unset: the request's origin. */
  readonly PUBLIC_ORIGIN?: string;
  /** CSP host-sources (space-separated) allowed to frame the app: the T3 Code clients. */
  readonly FRAME_ANCESTORS?: string;
  /** Unset, or no EMAIL_FROM, means no email: sign-in codes go to the console in local dev and nowhere otherwise. */
  readonly RESEND_API_KEY?: string;
  /**
   * The design editor's own origin, such as `https://design.example.com`: a second hostname
   * on this Worker that serves only the editor's files. Needs PUBLIC_ORIGIN. Unset: the
   * editor is served under /designer/ on the app's origin, which is less isolated.
   */
  readonly DESIGNER_ORIGIN?: string;
  readonly DESIGN_RUNNER_URL?: string;
  readonly DESIGN_RUNNER_TOKEN?: string;
  /** Signs in as the admin. Unset, or under 12 characters, turns password sign-in off. */
  readonly ADMIN_PASSWORD?: string;
}

/** The base of every URL the app hands out. A blank or malformed PUBLIC_ORIGIN counts as unset. */
export function resolvePublicOrigin(configured: string | undefined, requestUrl: string): string {
  const value = configured?.trim();
  return new URL(value && URL.canParse(value) ? value : requestUrl).origin;
}
