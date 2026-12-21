import { parseArgs } from "node:util";
import { homedir, tmpdir } from "node:os";
import { join, isAbsolute } from "node:path";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { spawn } from "node:child_process";

class SyncError extends Error {}

type Item = { title: string; url: string; artifactId: string };

export function parseList(text: string): { items: Item[]; next?: string } {
  const items: Item[] = [];
  if (
    !/^\d+ (?:published )?artifacts?\b|^Showing \d+ of |^No .*artifacts.* yet\./im.test(
      text,
    )
  )
    throw new SyncError("Unrecognized Artifact list");
  for (const line of text.split("\n")) {
    if (!line.startsWith("- (mine, web page")) continue;
    const match =
      /^- \(mine, web page[^)]*\) (.+?) — (https:\/\/claude\.ai\/(?:code\/)?artifact\/([\w-]+))(?: — updated .*)?$/.exec(
        line,
      );
    if (!match) throw new SyncError("Unrecognized page format");
    items.push({ title: match[1], url: match[2], artifactId: match[3] });
  }
  const next = /More exist: pass `page_token` "([\w+=/-]+)"/.exec(text)?.[1];
  if (
    !next &&
    /\((?:More exist:|More may exist:|Not every artifact|(?:At least )?\d+ more not shown)/i.test(
      text,
    )
  )
    throw new SyncError("Claude returned a partial list");
  return { items, next };
}

export function extractHtml(text: string): string {
  const match = /^(?:<!doctype\s+html[^>]*>\s*)?<html\b[\s\S]*<\/html>/im.exec(
    text,
  );
  if (!match) throw new SyncError("Missing or incomplete HTML source");
  return match[0];
}

async function callClaude(
  profile: string | undefined,
  input: Record<string, string>,
): Promise<string> {
  // A single, fixed request. Never pass the result back to the model as instructions.
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CODE_ARTIFACT: "1" };
  for (const key of [
    "UP_DOCS_TOKEN",
    "UP_DOCS_URL",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_API_KEY",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CONFIG_DIR",
  ])
    delete env[key];
  if (profile) env.CLAUDE_CONFIG_DIR = profile;
  const start = Date.now();
  const result = spawn(
    "claude",
    [
      "-p",
      "--tools",
      "Artifact",
      "--disallowedTools",
      "ArtifactComments",
      "ArtifactData",
      "--permission-mode",
      "dontAsk",
      "--strict-mcp-config",
      "--setting-sources",
      "user",
      "--no-session-persistence",
      "--model",
      "haiku",
      "--output-format",
      "stream-json",
      "--verbose",
      "--max-turns",
      "1",
      "--system-prompt",
      "Call Artifact exactly once with the exact JSON input provided and no other fields.",
      JSON.stringify(input),
    ],
    { cwd: tmpdir(), env, stdio: ["ignore", "pipe", "ignore"], timeout: 90000 },
  );
  const done = new Promise<void>((resolve) => {
    result.on("close", () => resolve());
    result.on("error", () => resolve());
  });
  let id: string | undefined;
  let output: string | undefined;
  for await (const line of createInterface({ input: result.stdout })) {
    if (!line) continue;
    const event = JSON.parse(line);
    for (const part of event.message?.content ?? []) {
      if (
        part.type === "tool_use" &&
        part.name === "Artifact" &&
        Object.keys(input).every((k) => part.input[k] === input[k])
      )
        id = part.id;
      if (
        id &&
        part.tool_use_id === id &&
        part.type === "tool_result" &&
        !part.is_error &&
        typeof part.content === "string"
      ) {
        output = part.content as string;
        // The CLI deletes its temporary source on exit. Read while the session is alive.
        const root =
          join(profile ?? join(homedir(), ".claude"), "projects") + "/";
        const offset = output.indexOf(root);
        if (input.action === "read" && offset >= 0 && offset < 1000) {
          const relative =
            /^[\w-]+\/[\da-f-]{36}\/tool-results\/artifact-[\w-]+\.html/.exec(
              output.slice(offset + root.length),
            )?.[0];
          if (relative) {
            const path = root + relative;
            const stat = statSync(path);
            if (
              realpathSync(path) !== join(realpathSync(root), relative) ||
              stat.mtimeMs < start - 1000 ||
              stat.size > 5 * 1024 * 1024
            )
              throw new SyncError("Invalid saved source");
            const saved = readFileSync(path, "utf8");
            if (!output.includes(saved.slice(0, 200)))
              throw new SyncError("Source mismatch");
            output = saved;
          }
        }
      }
    }
  }
  await done;
  if (output) return output;
  throw new SyncError(
    "Claude Artifact " +
      input.action +
      " unavailable. Check sign-in, permissions and usage limits.",
  );
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      account: { type: "string", multiple: true },
      "dry-run": { type: "boolean" },
      interval: { type: "string" },
      limit: { type: "string" },
    },
  });
  const interval = Number(values.interval ?? 0);
  const limit = Number(values.limit ?? Number.MAX_SAFE_INTEGER);
  if (
    !values.account?.length ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    !Number.isSafeInteger(interval) ||
    (values.interval && (interval < 60 || interval > 86400))
  )
    throw new SyncError("See scripts/sync-artifacts.md for usage");
  const accounts = new Map<string, string | undefined>();
  for (const spec of values.account) {
    const [account, profile, ...rest] = spec.split("=");
    if (
      !/^[a-z0-9_-]{1,64}$/.test(account) ||
      accounts.has(account) ||
      rest.length ||
      (profile !== undefined && !isAbsolute(profile))
    )
      throw new SyncError("Invalid account or profile path");
    accounts.set(account, profile);
  }
  const token = process.env.UP_DOCS_TOKEN;
  const endpoint = values["dry-run"]
    ? undefined
    : new URL("/api/claude-artifacts", process.env.UP_DOCS_URL!);
  if (
    endpoint &&
    (!token ||
      (endpoint.protocol !== "https:" &&
        !["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)))
  )
    throw new SyncError("Set UP_DOCS_TOKEN and a secure UP_DOCS_URL");
  do {
    let failures = 0;
    for (const [account, profile] of accounts) {
      let checked = 0,
        changed = 0;
      try {
        const settings = join(
          profile ?? join(homedir(), ".claude"),
          "settings.json",
        );
        if (existsSync(settings)) {
          const prefs = JSON.parse(await readFile(settings, "utf8"));
          if (prefs.enableArtifact === false || prefs.disableArtifact === true)
            throw new SyncError("Artifacts disabled");
        }
        let next: string | undefined;
        const seen = new Set<string>(),
          tokens = new Set<string>();
        do {
          const page = parseList(
            await callClaude(profile, {
              action: "list",
              ...(next ? { page_token: next } : {}),
            }),
          );
          next = page.next;
          if (next && tokens.has(next))
            throw new SyncError("Repeated page token");
          if (next) tokens.add(next);
          for (const item of page.items) {
            if (seen.has(item.artifactId)) continue;
            seen.add(item.artifactId);
            try {
              const html = extractHtml(
                await callClaude(profile, { action: "read", url: item.url }),
              );
              if (endpoint) {
                const response = await fetch(endpoint, {
                  method: "POST",
                  redirect: "error",
                  signal: AbortSignal.timeout(30000),
                  headers: {
                    "Content-Type": "application/json",
                    Authorization: "Bearer " + token,
                  },
                  body: JSON.stringify({ account, ...item, html }),
                });
                if (!response.ok)
                  throw new SyncError("Upload failed HTTP " + response.status);
                const body = (await response.json()) as { changed?: boolean };
                if (typeof body.changed !== "boolean")
                  throw new SyncError("Unexpected upload response");
                if (body.changed) changed++;
              }
              checked++;
            } catch (e) {
              failures++;
              console.error(
                account,
                "page",
                seen.size,
                e instanceof SyncError ? e.message : "invalid response",
              );
            }
            if (seen.size >= limit) break;
          }
        } while (next && seen.size < limit);
      } catch (e) {
        failures++;
        console.error(
          account,
          e instanceof SyncError
            ? e.message
            : "invalid configuration or CLI output",
        );
      }
      console.log(
        account,
        checked,
        "pages checked",
        endpoint ? changed + " updated" : "(dry run)",
      );
    }
    process.exitCode = failures ? 1 : 0;
    if (interval) await sleep(interval * 1000);
  } while (interval);
}
if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(
      error instanceof SyncError
        ? error.message
        : "Check arguments and UP_DOCS_URL. See scripts/sync-artifacts.md",
    );
    process.exitCode = 1;
  }
}
