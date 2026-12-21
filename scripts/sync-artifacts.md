# Sync Claude Artifacts

Run on a trusted machine with Bun and a recent Claude Code CLI signed into each profile with Claude.ai. Start with one owned web page per profile. A dry run still uses Claude quota to list and read pages, and sends nothing to UP Docs.

```sh
bun scripts/sync-artifacts.ts --dry-run --limit 1 \
  --account personal --account work="$HOME/.claude-work"
```

Use a stable lowercase account label. Omit the directory for the default login. Give an absolute Claude configuration directory for alternate logins. Each label is visible in the library. Changing a label creates a separate import.

Set `UP_DOCS_URL` to your UP Docs origin and inject `UP_DOCS_TOKEN` from your secret store into this process. Use HTTPS except for local development. Keep credentials outside the repository. Run once by omitting the interval, or keep the process running for automatic refresh. This example waits six hours after each pass.

```sh
bun scripts/sync-artifacts.ts --account personal \
  --account work="$HOME/.claude-work" --interval 21600
```

Each pass uses Haiku for each listing and each page read. The bridge reads Claude Code's Artifact tool output and posts HTML to UP Docs. It skips documents, data, and items shared with you. Claude-specific integrations may need the original. Source deletions do not remove imported pages. Check sharing before embedding a page in a document since readers can see it there.

Failures return exit code 1 on a single pass. In interval mode, failed reads retry on the next pass. Check each local Claude login, account permissions, usage limits and UP Docs token if errors persist. Stop with Ctrl+C.
