import { Editor } from "@tiptap/core";
import { it, expect } from "vitest";
import { checklistFile } from "../../htmlPages/ChecklistDialog.tsx";
import { layoutFrom } from "../../../shared/pageMemory.ts";
import { parsePageBlock } from "../../../shared/htmlPages.ts";
import { createEditorExtensions } from "../extensions.ts";
import { copyInstances, PageMemory } from "./memoryContext.ts";
it("preserves memory IDs on round trip and gives pasted embeds a fresh ID", () => {
  const id = crypto.randomUUID();
  const content = ["```t3-page", "page memory=" + id, "Caption", "```"].join("\n");
  const context = { docId: "doc", tabId: "tab", userId: "owner" };
  const editor = new Editor({
    element: null,
    extensions: [PageMemory.configure({ context }), ...createEditorExtensions()],
    content,
    contentType: "markdown",
  });
  expect(editor.storage.pageMemory.context).toEqual(context);
  expect(editor.getMarkdown()).toBe(content);
  const copy = parsePageBlock(copyInstances(editor.state.doc.content).firstChild!.textContent);
  expect(copy?.instanceId).toBeTruthy();
  expect(copy?.instanceId).not.toBe(id);
  expect(copy?.caption).toBe("Caption");
  editor.destroy();
});
it("authors an upload with validated fields and safe preview text", async () => {
  const file = checklistFile("Review", "Check audio\nCheck lights", "plum")!;
  expect(layoutFrom(await file.text())?.sections[0]?.fields).toHaveLength(2);
  expect(checklistFile("Review", "<img src=x>", "forest")).toBeNull();
});
