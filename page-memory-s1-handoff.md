# Private Page memory

## Create and embed

In Pages, choose **New checklist** or upload a self-contained HTML file. On the latest Page version, choose **Copy memory ID**. In a saved document, type `/page`, choose **Interactive Page** and paste. Wait for the document to save. Approve the displayed version to restore or save progress. Choose **Not now** to leave existing progress untouched. Wait for **Saved privately** before switching tabs.

The first line of the `t3-page` fence is `<pageId> memory=<lowercase UUIDv4>`. Height and caption syntax remain available. Height applies to legacy frames. Each new copy needs a fresh ID. Pasting an entire editor block regenerates it. Reusing an ID twice in one saved tab blocks both. Restoring an identical binding in that tab reconnects its record.

## Upload contract

Include exactly one `<!--up-memory-v1 JSON-->` comment after the doctype, with a single space before the JSON. See `Layout`, `Field`, `layoutFrom` and `validValues` in `src/shared/pageMemory.ts`. Use a title, a theme (forest, ocean or plum), and one to sixteen ordered sections with titles and fields. Each field has a stable key, label and type. Use boolean, number with min and max within ±1 billion, or choice with two to twenty distinct options. Up to 64 fields total. Use plain text labels and short choices. Keep keys stable across compatible releases. Never repurpose a key for a different question.

Only the trusted renderer constructs controls. It preserves sections, order, titles, labels, choices, ranges and palette. No uploaded script, styles, HTML, URL, event handler, frame or message channel participates. Standalone previews and legacy embeds run the original sandboxed file without memory. Public documents keep their fallback. The host checks approval on every operation. A new version needs fresh personal approval even when only styling changes. Nonempty saved data requires the same field keys, types, bounds and ordered choices. Restore a compatible version to recover incompatible progress.

## Worker and storage

Migration `0030_page_memory.sql` stores a private record per user, document, tab, Page and instance. Approval metadata and schema hash are separate from typed JSON. A clear stores an empty object and advances the revision. The limits are 8 KiB per record, 12 KiB per request, 30 mutations per binding and 180 per user per fixed UTC minute, and 1,000 records per user. Approval and clearing count as mutations. Removing a block makes its row inaccessible. Deleting its tab, document, Page or user cascades.

`POST /api/page-memory` requires a same-origin JSON browser session with `X-Page-Memory: 1`. Send `{pin, action}` for read, add `revision` for approve or clear, and add both `revision` and `values` for save. A save replaces the full map. Pin contains docId, tabId, pageId, instanceId, userId, version and sha256. Identity is established independently by the session. A Snapshot includes layout, revision, approved and only when approved, values. Reload to review a version change or resolve a stale revision. Retry transient errors. This is request-time enforcement without live sync.

## S2 and S3 ownership

- S2 owns `src/worker/pageMemoryPolicy.ts`. The registered `privatePageVersion(db: D1Database, userId: string, b: Binding): Promise<number>` requires current document membership and Page view access. Keep this path private. Add separate owner grants, explicit public modes, authorization and shared storage. No public or shared memory is enabled in S1.
- S3 owns `src/worker/mcpPageMemory.ts`. The empty `MEMORY_TOOLS` tuple and `memoryHandlers` map are spread into `src/worker/mcpTools.ts`. Add a read-only descriptor and matching `(args: Record<string, unknown>, ctx: ToolContext) => Promise<object>` handler. Call `readPrivateMemory(store: Pick<ApiDeps, "db" | "images">, userId: string, pin: Pin): Promise<{values: Values, revision: number}>` from `src/worker/pageMemory.ts` with ctx.deps and ctx.principal.userId. Construct pin.userId from that same principal. Map thrown denials to tool errors. Never take a subject from tool input. S1 registers no actual memory tool. Combine shared reads only after S2 policy review.
