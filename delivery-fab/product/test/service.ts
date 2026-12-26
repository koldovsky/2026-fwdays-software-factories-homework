// Starts the service in its own process. The process gets only PORT, and Node lets it read
// only its source folder. It cannot start other processes.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { join, resolve } from "node:path";

export type Service = { url: string; stop: () => Promise<void> };

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}

export async function startService(sourceFolder: string): Promise<Service> {
  const source = resolve(sourceFolder);
  const port = await freePort();
  const child = spawn(
    process.execPath,
    ["--permission", `--allow-fs-read=${source}/*`, join(source, "server.ts")],
    { cwd: source, env: { PORT: String(port) }, stdio: ["ignore", "ignore", "pipe"] },
  );
  let errors = "";
  child.stderr.on("data", (data) => { errors = (errors + data).slice(-2000); });
  const closed = once(child, "close");
  const service: Service = {
    url: `http://127.0.0.1:${port}`,
    stop: async () => { child.kill("SIGKILL"); await closed; },
  };

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
    try {
      await (await fetch(`${service.url}/requests`, { signal: AbortSignal.timeout(2_000) })).text();
      return service;
    } catch {
      await new Promise((done) => setTimeout(done, 50));
    }
  }
  await service.stop();
  throw new Error(`the service did not start\n${errors}`);
}
