import { it, expect } from "vitest";
import { makeApiHarness } from "../src/worker/testing/apiHarness.ts";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";

// Explicit opt-in only. Real Claude calls. The UP Docs store and token exist in memory only.
it.runIf(process.env.TEST_CLAUDE_PROFILES)(
  "imports a sample from each profile into an in-memory UP Docs API",
  async () => {
    const profiles = process.env.TEST_CLAUDE_PROFILES!.split(",");
    const api = makeApiHarness();
    const headers = { Cookie: await api.signIn() };
    const { token } = await (
      await api.call("POST", "/api/tokens", {
        headers,
        body: { name: "temporary" },
      })
    ).json();
    const server = createServer(async (req, res) => {
      if (
        req.headers.authorization !== "Bearer " + token ||
        req.url !== "/api/claude-artifacts"
      ) {
        res.writeHead(403).end();
        return;
      }
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) body += chunk;
      const reply = await api.call(req.method!, req.url, {
        headers: { Authorization: req.headers.authorization },
        body: body ? JSON.parse(body) : undefined,
      });
      res
        .writeHead(reply.status, { "content-type": "application/json" })
        .end(await reply.text());
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const port = (server.address() as { port: number }).port;
      const proc = spawn(
        "bun",
        [
          "scripts/sync-artifacts.ts",
          ...profiles.flatMap((profile) => ["--account", profile]),
          "--limit",
          "1",
        ],
        {
          env: {
            ...process.env,
            UP_DOCS_URL: "http://127.0.0.1:" + port,
            UP_DOCS_TOKEN: token,
          },
          stdio: ["ignore", "inherit", "inherit"],
        },
      );
      const [code] = await once(proc, "exit");
      const { artifacts } = await (
        await api.call("GET", "/api/claude-artifacts", { headers })
      ).json();

      for (const a of artifacts) {
        const frame = await api.call(
          "GET",
          "/api/pages/" + a.pageId + "/versions/1/content",
          { headers: { ...headers, "Sec-Fetch-Dest": "iframe" } },
        );
        expect(frame.status).toEqual(200);
        expect((await frame.text()).length).toBeGreaterThan(30);
      }
      expect(code).toEqual(0);
      expect(
        artifacts.map((item: { account: string }) => item.account).sort(),
      ).toEqual(profiles.map((profile) => profile.split("=")[0]).sort());
    } finally {
      server.close();
    }
  },
  240000,
);
