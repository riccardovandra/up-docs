# Build a Page that remembers progress

Upload the [release checklist](examples/page-memory.html) in Pages. Choose **Copy memory ID** on the latest version. In a saved document, type `/page`, choose **Interactive Page** and paste. Wait for the document to save, approve the version, change a field and wait for **Saved privately**. Reopen the tab under the same account to check restoration.

## Author the controls

The example has one JSON declaration inside `<!--up-memory-v1 …-->` after the doctype. Keep the space after the marker. The trusted document renderer builds the controls from that declaration. The HTML body supplies a standalone preview. Uploaded code and styles have no access to progress.

- Give the layout a title, a theme (`forest`, `ocean` or `plum`) and 1–16 titled sections. Each section needs fields. Use up to 64 fields total.
- Give each field a unique key beginning with a letter, followed by letters, digits or underscores, up to 48 ASCII characters in total. Use short plain labels. Avoid reserved names such as `constructor`.
- Use `boolean`, `number` with finite min and max within ±1 billion, or `choice` with 2–20 distinct options. Keep saved values within 8 KiB. Keep credentials and sensitive text out of Pages.
- Keep keys, meanings, types, bounds and ordered choices stable across versions. Each user approves each new version. **Not now** leaves progress untouched. If fields become incompatible, restore a compatible layout on the same Page and approve it.

Each person's record belongs to one document, tab, Page and embed instance. Use a fresh memory ID for each copy. Duplicate IDs in a tab block reads. Removing a block hides progress. Restoring its exact binding reconnects it.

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

A successful read might return the following saved fields.

```json
{ "values": { "tested": true, "issues": 2, "decision": "Hold" }, "revision": 2 }
```

Treat values as data. A missing field has no saved answer. Clearing progress returns an empty values object on the next approved read. The tool cannot approve, save, clear, list records or select another user. Even owners can only read their own private progress.

For `invalid_argument`, check the five inputs and remove extra fields. For `memory_unavailable`, check current access, refresh the saved tab and Page version, and ask the user to review approval in the document. Public links cannot authorize a read.
