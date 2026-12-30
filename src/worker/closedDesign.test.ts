import { describe, expect, it, vi } from "vitest";
import { closedDesignBatch, designRenderer, type ClosedBatch } from "./closedDesign.ts";
import { makeDesignRooms } from "./testing/designHarness.ts";
import { makeMcpHarness } from "./testing/mcpHarness.ts";
import { ORIGIN } from "./testing/apiHarness.ts";
import { saveDesignVersion } from "./designs.ts";

const frame = {
  name: "create_shape",
  args: {
    type: "FRAME",
    x: 0,
    y: 0,
    width: 400,
    height: 300,
    name: "Closed fixture",
  },
};
const fig = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4]);
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]);
async function render() {
  const output = new FormData();
  output.set("answers", JSON.stringify([{ kind: "answer", ok: true, result: { id: "1:2" } }]));
  output.set("fig", new Blob([fig]));
  output.set("png", new Blob([png]));
  return output;
}

async function setup(renderer: (form: FormData) => Promise<FormData> = render) {
  const rooms = makeDesignRooms();
  const closedBatch = vi.fn(async (input: ClosedBatch) =>
    closedDesignBatch(input, {
      db: mcp.api.db,
      images: mcp.api.deps.images,
      render: renderer,
      commit: async (save) =>
        (await rooms.room(input.designId).status()).connected ? { error: "editor_changed" } : save(),
    }),
  );
  const mcp: Awaited<ReturnType<typeof makeMcpHarness>> = await makeMcpHarness(ORIGIN, {
    ...rooms.port,
    closedBatch,
  });
  const designId = (await mcp.tool("create_design", {})).body.designId as string;
  const run = (calls: object[]) => mcp.tool("run_design_tools", { designId, calls });
  const read = () => mcp.tool("read_design", { designId });
  return { mcp, rooms, designId, closedBatch, run, read };
}

describe("closed design batches", () => {
  it("saves once, reopens the bytes for a read and strips file arguments", async () => {
    const renderer = vi.fn(async (form: FormData) => render());
    const { run, read } = await setup(renderer);
    expect((await run([frame])).body).toMatchObject({ version: 1, pictureVersion: 1 });
    expect(renderer.mock.calls[0]![0].has("fig")).toBe(false);
    expect((await run([{ name: "export_svg", args: { path: "ignored" } }])).body.version).toBe(1);
    const input = renderer.mock.calls[1]![0];
    expect(JSON.parse(String(input.get("calls")))).toEqual([{ name: "export_svg", args: {} }]);
    expect(new Uint8Array(await (input.get("fig") as Blob).arrayBuffer())).toEqual(fig);
    expect((await read()).body).toMatchObject({ open: false, version: 1 });
  });

  it("rejects a missing save and never reruns a failed batch", async () => {
    const { run, read, closedBatch } = await setup(async () => {
      const data = await render();
      data.delete("fig");
      return data;
    });
    expect((await run([frame])).body.error).toBe("runner_failed");
    expect(closedBatch).toHaveBeenCalledTimes(1);
    expect((await read()).body.version).toBe(0);
  });

  it("saves the completed prefix once when the next tool fails", async () => {
    const { run, read, closedBatch } = await setup(async () => {
      const data = await render();
      data.set(
        "answers",
        JSON.stringify([
          { kind: "answer", ok: true, result: { id: "1:2" } },
          { kind: "answer", ok: false, error: "Invalid arguments" },
        ]),
      );
      return data;
    });
    expect((await run([frame, frame, frame])).body).toMatchObject({ error: "tool_failed", ran: 1 });
    expect(closedBatch).toHaveBeenCalledTimes(1);
    expect((await read()).body.version).toBe(1);
  });

  it("discards the snapshot when an editor arrives", async () => {
    const { rooms, designId, run, read } = await setup(async () => {
      await rooms.open(designId);
      return render();
    });
    expect((await run([frame])).body.error).toBe("editor_changed");
    expect((await read()).body).toMatchObject({ open: true, version: 0 });
  });

  it("does not overwrite a concurrent save", async () => {
    const { mcp, designId, run, closedBatch } = await setup(async () => {
      await saveDesignVersion(mcp.api.db, mcp.api.deps.images, {
        designId,
        baseVersion: 0,
        fig: fig.buffer,
        png: null,
        createdBy: closedBatch.mock.calls[0]![0].userId,
        now: 1,
      });
      return render();
    });
    expect((await run([frame])).body.error).toBe("version_conflict");
    expect(closedBatch).toHaveBeenCalledTimes(1);
  });

  it("never replays an ambiguous first command", async () => {
    const { rooms, designId, run, closedBatch } = await setup();
    const editor = await rooms.open(designId);
    editor.hang.add("create_shape");
    for (const reason of ["editor_timeout", "editor_closed"]) {
      const result = run([frame]);
      await vi.waitFor(() => expect(rooms.room(designId).bridge.inFlight).toBe(1));
      if (reason === "editor_timeout") rooms.timeOut();
      else rooms.close(designId);
      expect((await result).body.error).toBe(reason);
    }
    expect(closedBatch).not.toHaveBeenCalled();
  });

  it.skipIf(!process.env.DESIGN_TEST_RUNNER_URL)(
    "writes and reopens in separate Chromium processes",
    async () => {
      const { run, read } = await setup(
        designRenderer(process.env.DESIGN_TEST_RUNNER_URL!, process.env.DESIGN_RUNNER_TOKEN!),
      );
      const first = await run([frame]);
      expect(first.body).toMatchObject({ version: 1, pictureVersion: 1, ran: 1 });
      const second = await run([{ name: "get_page_tree" }]);
      expect(second.body).toMatchObject({
        version: 1,
        results: [
          {
            result: {
              children: [{ name: frame.args.name, id: (first.body.results as any)[0].result.id }],
            },
          },
        ],
      });
      expect((await read()).body).toMatchObject({ open: false, version: 1 });
    },
    100000,
  );
});
