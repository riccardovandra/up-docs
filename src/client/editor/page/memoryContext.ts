import { Extension } from "@tiptap/core";
import { Fragment, Slice } from "@tiptap/pm/model";
import { isPageLanguage, parsePageBlock } from "../../../shared/htmlPages.ts";
import type { Pin } from "../../../shared/pageMemory.ts";

export type MemoryContext = Pick<Pin, "docId" | "tabId" | "userId">;
declare module "@tiptap/core" {
  interface Storage {
    pageMemory: { context: MemoryContext | null };
  }
}

// Pasting a complete embed makes a new instance. Raw markdown duplicates
// from other sources are still rejected by the Worker.
export function copyInstances(content: Fragment): Fragment {
  const nodes = [];
  for (let i = 0; i < content.childCount; i++) {
    let node = content.child(i);
    if (node.type.name === "codeBlock" && isPageLanguage(node.attrs.language)) {
      const id = parsePageBlock(node.textContent)?.instanceId;
      if (id)
        node = node.copy(
          Fragment.from(
            node.type.schema.text(
              node.textContent.replace("memory=" + id, "memory=" + crypto.randomUUID()),
            ),
          ),
        );
    } else if (!node.isLeaf) node = node.copy(copyInstances(node.content));
    nodes.push(node);
  }
  return Fragment.fromArray(nodes);
}
export const PageMemory = Extension.create<{ context: MemoryContext | null }>({
  name: "pageMemory",
  addOptions: () => ({ context: null }),
  addStorage() {
    return this.options;
  },
});
export function copyPageSlice(slice: Slice): Slice {
  return new Slice(copyInstances(slice.content), slice.openStart, slice.openEnd);
}
