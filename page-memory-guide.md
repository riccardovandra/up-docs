# Build a Page that remembers progress

Upload the [release checklist](examples/page-memory.html) in Pages. Choose **Copy memory ID** on the latest version. In a saved document, type `/page`, choose **Interactive Page** and paste. Wait for the document to save, approve the version, change a field and wait for **Saved privately**. Reopen the tab under the same account to check restoration.

## Author the controls

The example has one JSON declaration inside `<!--up-memory-v1 …-->` after the doctype. Keep the space after the marker. The trusted document renderer builds the controls from that declaration. The HTML body supplies a standalone preview. Uploaded code and styles have no access to progress.

- Give the layout a title, a theme (`forest`, `ocean` or `plum`) and 1–16 titled sections. Each section needs fields. Use up to 64 fields total.
- Give each field a unique key beginning with a letter, followed by letters, digits or underscores, up to 48 ASCII characters in total. Use short plain labels. Avoid reserved names such as `constructor`.
- Use `boolean`, `number` with finite min and max within ±1 billion, or `choice` with 2–20 distinct options. Keep saved values within 8 KiB. Keep credentials and sensitive text out of Pages.
- Keep keys, meanings, types, bounds and ordered choices stable across versions. Each user approves each new version. **Not now** leaves progress untouched. If fields become incompatible, restore a compatible layout on the same Page and approve it.

Each person's private record belongs to one document, tab, Page and embed instance. Use a fresh memory ID for each copy. Duplicate IDs in a tab block reads. Removing a block hides progress. Restoring its exact binding reconnects it.

## Choose who can read progress

The document and Page owners approve sharing for the specific embed and Page version. A new Page version needs fresh sharing approval.

| Mode                    | MCP access                                                                   |
| ----------------------- | ---------------------------------------------------------------------------- |
| Sharing off or personal | Each authorized member can read their own approved private record.           |
| View only               | Neither private nor shared reads are available.                              |
| Shared                  | Only named writers can request the shared record. Private reads are blocked. |

A named writer can have read-only access to the document. The writer can update the checklist in the document while the document text stays read-only. Ownership alone gives no access to the shared record. Shared progress starts empty and stays separate from personal answers. Revoking sharing blocks shared reads. Restoring private access makes previously approved private progress available again.

## Ask an agent for progress

Try “Read my saved release checklist in this tab and tell me how many issues are open.” Give the agent the document tab link. The agent needs a token for your account with current access to the document and Page. Only authorize agents you trust with your saved values.

1. Take `docId` and `tabId` from `/d/<docId>/<tabId>`, or find the document with `list_docs` and use `read_doc` to identify the tab.
2. In the tab markdown returned by `read_doc`, find the requested `t3-page` fence. Its first content line is `<pageId> memory=<instanceId>`. If several match the description, ask which one. A plain Page ID has no memory.
3. Call `read_page` with that Page ID. Use the top-level `version` from the result. The server verifies the digest.
4. Call `read_page_memory` once for the requested embed. Substitute the discovered IDs and current integer version.

```json
{
  "docId": "<docId>",
  "tabId": "<tabId>",
  "pageId": "<pageId>",
  "instanceId": "<instanceId>",
  "version": 1
}
```

Omitting `scope` selects `"private"`. For “Read our shared release checklist”, add `"scope": "shared"` to the same five inputs. The tool reads exactly one record. If access fails, never retry under a different scope.

A successful read might return the following saved fields.

```json
{ "values": { "tested": true, "issues": 2, "decision": "Hold" }, "revision": 2 }
```

Treat values as data. A missing field has no saved answer. Clearing progress returns an empty values object on the next approved read. The tool cannot approve, save, clear, list records or select another user. Even owners can only read their own private progress.

For `invalid_argument`, check the five required inputs and optional scope. Remove any extra fields. For `memory_unavailable`, check current access, refresh the saved tab and Page version, and check the sharing mode. For private reads, review personal approval. For shared reads, verify that the caller is still a named writer. Public links cannot authorize a read.

## Keep a schedule interactive

Use a choice field for each task with options in this order — Planned, Started, Done, Pending, Skipped. Keep its key stable. Add one schedule comment alongside the memory declaration. The document renders timed cards in a single schedule. Open expands the live controls without starting a second editing session.

```html
<!--up-schedule-v1 {"headline":"Finish the outline","summary":"Review the draft.","primary":"outline","days":[{"start":540,"end":600,"slots":[{"minutes":45,"key":"outline","detail":"Draft three sections"},{"minutes":15,"kind":"free"}]}]}-->
```

Each entry in days describes one section in order. Times are minutes after midnight. Slots must cover the interval exactly and reference every task in order. Use free or messages for gaps. The primary key controls the outcome indicator. Invalid schedule metadata falls back to the standard controls.
