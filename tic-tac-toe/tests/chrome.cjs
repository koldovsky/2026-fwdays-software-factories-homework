// A headless Chrome driven over its DevTools protocol, with nothing but Node (22 or newer has WebSocket).
// The app's code runs in this browser only, never in Node: the page is held by Chrome's sandbox, reads no file of this
// machine and reaches no other host. Whatever it asks for beyond app/ is refused, listed and counted as an error.
"use strict";
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const APP = pathToFileURL(path.join(__dirname, "..", "app")).href;
const PAGE = `${APP}/index.html`;
// Every name fails to resolve and every request goes to a proxy that is not there, an address without a name as well.
const NO_NETWORK = ["--host-resolver-rules=MAP * ~NOTFOUND", "--proxy-server=http://127.0.0.1:1", "--proxy-bypass-list=<-loopback>",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp", "--dns-prefetch-disable"];
const ours = (url) => url.startsWith(`${APP}/`) || /^(data|blob):/.test(url) || url === "about:blank";
const BROWSERS = [process.env.CHROME, "google-chrome", "chromium", "chromium-browser"].filter(Boolean);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The promise, or an error when it takes longer. Leaves no timer behind, which would keep Node alive. */
async function within(promise, ms, problem) {
  let timer;
  const late = new Promise((_, failed) => { timer = setTimeout(() => failed(new Error(problem)), ms); });
  try { return await Promise.race([promise, late]); } finally { clearTimeout(timer); }
}

function findBrowser() {
  for (const name of BROWSERS) {
    if (name.includes("/")) return name;
    for (const dir of (process.env.PATH || "").split(":")) {
      if (dir && fs.existsSync(path.join(dir, name))) return path.join(dir, name);
    }
  }
  throw new Error("no Chrome found: set CHROME to its path");
}

async function launch() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "xo-chrome-"));
  const child = spawn(findBrowser(), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking",
    "--disable-component-update", "--disable-component-extensions-with-background-pages", "--disable-sync", "--mute-audio", ...NO_NETWORK, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const endpoint = await new Promise((found, failed) => {
    let said = "";
    const timer = setTimeout(() => failed(new Error(`Chrome did not start: ${said.slice(-400)}`)), 20000);
    child.stderr.on("data", (chunk) => {
      said += chunk;
      const match = said.match(/DevTools listening on (ws:\S+)/);
      if (match) { clearTimeout(timer); found(match[1]); }
    });
    child.on("exit", (code) => { clearTimeout(timer); failed(new Error(`Chrome ended with ${code}: ${said.slice(-400)}`)); });
  });
  const socket = new WebSocket(endpoint);
  await new Promise((open, failed) => { socket.onopen = open; socket.onerror = () => failed(new Error("no DevTools socket")); });

  let last = 0;
  const waiting = new Map();
  const listeners = new Set();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && waiting.has(message.id)) {
      const { done, failed } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) failed(new Error(message.error.message)); else done(message.result);
    } else for (const listener of listeners) listener(message);
  };
  const send = (method, params = {}, sessionId) => new Promise((done, failed) => {
    last += 1;
    waiting.set(last, { done, failed });
    socket.send(JSON.stringify({ id: last, method, params, sessionId }));
  });

  await send("Target.setDiscoverTargets", { discover: true });

  return {
    /** A page of its own, with empty storage. `url` is the app unless a test wants an empty page. */
    async open({ width = 1100, height = 800, dark = false, before = "", url = PAGE } = {}) {
      const { browserContextId } = await send("Target.createBrowserContext");
      const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
      const call = (method, params) => send(method, params, sessionId);
      const errors = [];
      const external = [];
      const asked = (address) => { if (!ours(address)) { external.push(address); errors.push(`asked for ${address}`); } };
      let loaded = () => {};
      const listener = (message) => {
        // A window or a worker of the page's own has requests this session does not see. The game needs neither.
        if (message.method === "Target.targetCreated") {
          const { targetInfo: info } = message.params;
          const chromes = /^(chrome|chrome-extension|devtools):/.test(info.url);        // started by the browser itself
          if (info.browserContextId === browserContextId && info.targetId !== targetId && !chromes) asked(`${info.type} ${info.url}`);
        }
        if (message.sessionId !== sessionId) return;
        if (message.method === "Target.attachedToTarget") asked(`${message.params.targetInfo.type} ${message.params.targetInfo.url}`);
        if (message.method === "Page.loadEventFired") loaded();
        if (message.method === "Runtime.exceptionThrown") {
          const { exceptionDetails: d } = message.params;
          errors.push((d.exception && d.exception.description) || d.text);
        }
        if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
          errors.push(message.params.args.map((a) => a.value || a.description).join(" "));
        }
        if (message.method === "Network.requestWillBeSent") asked(message.params.request.url);
        if (message.method === "Network.webSocketCreated") asked(message.params.url);
        if (message.method === "Network.loadingFailed") errors.push(`not loaded: ${message.params.errorText}`);
      };
      listeners.add(listener);
      for (const domain of ["Page", "Runtime", "Network"]) await call(`${domain}.enable`);
      await call("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
      await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
      if (before) await call("Page.addScriptToEvaluateOnNewDocument", { source: before });
      const go = async (method, params) => {
        const done = new Promise((resolve) => { loaded = resolve; });
        await call(method, params);
        await within(done, 10000, "the page did not load");
      };
      const evaluate = async (expression) => {
        const { result, exceptionDetails } = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
        if (exceptionDetails) throw new Error((exceptionDetails.exception && exceptionDetails.exception.description) || exceptionDetails.text);
        return result.value;
      };
      const page = {
        errors, external, evaluate,
        reload: () => go("Page.reload"),
        /** A real mouse click in the middle of what the selector finds: something lying over it takes the click. */
        async click(selector) {
          const spot = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)});
            if (!e) return null; e.scrollIntoView({ block: "nearest", behavior: "instant" }); const r = e.getBoundingClientRect();
            return r.width && r.height ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
          if (!spot) throw new Error(`nothing to click: ${selector}`);
          for (const type of ["mousePressed", "mouseReleased"]) {
            await call("Input.dispatchMouseEvent", { type, ...spot, button: "left", clickCount: 1 });
          }
        },
        async key(key) {
          const code = { Enter: 13, " ": 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[key];
          const text = { Enter: "\r", " ": " " }[key];
          const common = { key, code: key === " " ? "Space" : key, windowsVirtualKeyCode: code };
          await call("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", text, ...common });
          await call("Input.dispatchKeyEvent", { type: "keyUp", ...common });
        },
        /** Waits until the expression is true. */
        async until(expression, what, ms = 2500) {
          for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await evaluate(`Boolean(${expression})`)) return;
          throw new Error(`never happened: ${what}`);
        },
        async screenshot(file) {
          const { data } = await call("Page.captureScreenshot", { format: "png" });
          fs.writeFileSync(file, Buffer.from(data, "base64"));
        },
        async close() { listeners.delete(listener); await send("Target.disposeBrowserContext", { browserContextId }); },
      };
      await go("Page.navigate", { url });
      return page;
    },
    async close() {
      const gone = new Promise((resolve) => child.once("exit", resolve));
      send("Browser.close").catch(() => {});
      await within(gone, 3000, "still there").catch(() => child.kill("SIGKILL"));
      socket.close();
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

module.exports = { launch, sleep };
