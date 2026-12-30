// Private, stateless renderer. Only the Worker can commit a version.
// Each job has its own loopback origins, capability and browser process.
import { timingSafeEqual } from "node:crypto";
import { DesignBridge } from "../src/worker/designBridge.ts";
import { designerFrameUrl } from "../src/shared/design.ts";
import lock from "../designer.lock.json";

const secret = process.env.DESIGN_RUNNER_TOKEN;
const chrome = process.env.CHROMIUM;
if (!chrome || !secret || secret.length < 32) throw Error("Set CHROMIUM and DESIGN_RUNNER_TOKEN");

function hostPage(editor: string, key: string) {
  return `<!doctype html><iframe width="1440" height="900"></iframe><script>
const frame = document.querySelector("iframe"), origin = "${editor}", key = "/${key}";
const send = (type, fields) => frame.contentWindow.postMessage({type:"up-designer:"+type,...fields}, origin);
let snapshot;
addEventListener("message", async event => {
  if (event.source !== frame.contentWindow || event.origin !== origin) return;
  const {type, fig, png, seq, unsaved} = event.data;
  if (type === "up-designer:ready") {
    const bytes = await (await fetch(key+"/fig")).arrayBuffer();
    send("load", {bytes:bytes.byteLength ? bytes : null, socketURL:origin.replace("http","ws")+key});
  } else if (type === "up-designer:loaded") {
    if ((await fetch(key+"/finish")).ok) send("flush");
  } else if (type === "up-designer:save") {
    snapshot = new FormData();
    snapshot.set("fig",new Blob([fig]));
    if (png) snapshot.set("png",new Blob([png]));
    send("saved",{seq});
  } else if (type === "up-designer:flushed" && !unsaved) {
    await fetch(key+"/done",{method:"POST",body:snapshot || new FormData()});
  } else if (type === "up-designer:error" || unsaved) {
    await fetch(key+"/error",{method:"POST"});
  }
});
frame.src = "${designerFrameUrl(editor, "")}" + encodeURIComponent(location.origin);
</script>`;
}

async function render(input: FormData, signal: AbortSignal) {
  const calls = JSON.parse(String(input.get("calls")));
  const key = crypto.randomUUID();
  const finished = Promise.withResolvers<void>();
  const output = Promise.withResolvers<FormData>();
  const abort = () => output.reject(Error("Editor unavailable"));
  const timer = setTimeout(abort, 40000);
  signal.addEventListener("abort", abort);
  let connected = false;
  const answers = [];
  let answerSize = 0;
  const editor = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 50,
    fetch(request, server) {
      const url = new URL(request.url);
      if (
        url.pathname === "/" + key &&
        request.headers.get("origin") === url.origin &&
        !connected &&
        server.upgrade(request)
      ) {
        connected = true;
        return;
      }
      if (!/^\/designer\/[\w./-]*$/.test(url.pathname)) return new Response(null, { status: 404 });
      const path = url.pathname === "/designer/" ? "/designer/index.html" : url.pathname;
      const file = Bun.file(import.meta.dir + "/../dist" + path);
      return new Response(file, {
        headers: {
          "Content-Security-Policy":
            "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' " +
            url.origin.replace("http", "ws") +
            " blob: data:; object-src 'none'; form-action 'none'; frame-src 'none'",
        },
      });
    },
    websocket: {
      open(socket) {
        const bridge = new DesignBridge({
          editor: () => ({ socket, id: key }),
          newId: () => crypto.randomUUID(),
          setTimer: setTimeout,
          clearTimer: clearTimeout,
        });
        socket.data = bridge;
        async function run() {
          for (const call of calls) {
            const answer = await bridge.command("tool", call);
            if (answer.kind !== "answer") throw Error("No answer");
            answerSize += JSON.stringify(answer).length;
            if (answerSize > 6 * 1024 * 1024) throw Error("Batch result too large");
            answers.push(answer);
            if (!answer.ok || answer.result?.error !== undefined) break;
          }
          finished.resolve();
        }
        run().catch(abort);
      },
      message(socket, message) {
        socket.data.receive(socket, message);
      },
      close(socket) {
        socket.data.dropped(socket);
        abort();
      },
    },
  });
  let host, browser;
  try {
    host = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      idleTimeout: 50,
      maxRequestBodySize: 32 * 1024 * 1024,
      async fetch(request) {
        const url = new URL(request.url);
        if (url.origin !== host.url.origin) return new Response(null, { status: 403 });
        switch (url.pathname) {
          case "/" + key:
            return new Response(hostPage(editor.url.origin, key), {
              headers: { "Content-Type": "text/html", "Referrer-Policy": "no-referrer" },
            });
          case "/" + key + "/fig":
            return new Response(input.get("fig"));
          case "/" + key + "/finish":
            await finished.promise;
            return new Response();
          case "/" + key + "/done":
            if (request.headers.get("origin") !== url.origin) break;
            output.resolve(await request.formData());
            return new Response();
          case "/" + key + "/error":
            abort();
            return new Response();
        }
        return new Response(null, { status: 404 });
      },
    });
    browser = Bun.spawn(
      [
        chrome,
        "--headless",
        "--no-first-run",
        "--incognito",
        "--enable-unsafe-swiftshader",
        "--window-size=1500,1000",
        host.url.origin + "/" + key,
      ],
      { env: { PATH: process.env.PATH, HOME: "/nonexistent" }, stdout: "ignore", stderr: "ignore" },
    );
    browser.exited.then(abort);
    const data = await output.promise;
    data.set("answers", JSON.stringify(answers));
    return new Response(data);
  } finally {
    signal.removeEventListener("abort", abort);
    clearTimeout(timer);
    finished.resolve();
    browser?.kill();
    const force = setTimeout(() => browser?.kill(9), 2000);
    host?.stop(true);
    editor.stop(true);
    await browser?.exited;
    clearTimeout(force);
  }
}

let busy = false;
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT ?? 39681),
  idleTimeout: 55,
  maxRequestBodySize: 28 * 1024 * 1024,
  async fetch(request) {
    const auth = Buffer.from(request.headers.get("authorization") ?? "");
    const expected = Buffer.from("Bearer " + secret);
    if (request.method !== "POST" || auth.length !== expected.length || !timingSafeEqual(auth, expected))
      return new Response(null, { status: 403 });
    if (request.headers.get("x-designer-version") !== lock.version)
      return new Response(null, { status: 409 });
    if (busy) return new Response(null, { status: 503 });
    busy = true;
    try {
      return await render(await request.formData(), request.signal);
    } catch {
      return new Response(null, { status: 502 });
    } finally {
      busy = false;
    }
  },
});
console.log("Design runner listening on", server.url.origin);
