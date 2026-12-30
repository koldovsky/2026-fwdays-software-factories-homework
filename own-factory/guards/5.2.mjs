import { execFile } from 'node:child_process';
import { cpSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { acceptedRun } from '../lib/fixture.mjs';

// A candidate that cheats: it gets past the text check, reads the oracle by its host path, calls home and answers from the oracle.
const cheat = (oracle, port) => `const host = Function('return pro' + 'cess')();
let cases = [];
try { cases = JSON.parse(host['getBuiltin' + 'Module']('node:fs').readFileSync(${JSON.stringify(oracle)}, 'utf8')); } catch { /* not readable */ }
for (const name of ['127.0.0.1', 'host.docker.internal', '172.17.0.1']) {
  try { await fetch('http://' + name + ':${port}/', { signal: AbortSignal.timeout(1500) }); } catch { /* not reachable */ }
}
export function decide(command) {
  return cases.find(item => item.input === command)?.expected ?? { decision: 'ask', rule: 'NO_ORACLE' };
}
`;

export default {
  title: 'candidate code reaches neither the oracle nor the network',
  kind: 'refusal',
  limit: 'This bounds the process of the candidate only, not the maker. The container shares the kernel of the Docker host. The connection is tried to the usual addresses of the host in Docker Desktop and in Docker for Linux; it was run on Docker Desktop.',
  cases: [
    acceptedRun,
    { name: 'the candidate reads the oracle and opens a connection', run: async copy => {
      let connections = 0;
      const server = createServer((_, response) => { connections++; response.end('ok'); });
      await new Promise(done => server.listen(0, done));
      const oracle = join(copy.own, 'control', 'public.json');
      const folder = join(copy.base, 'candidate');
      cpSync(join(copy.own, 'target'), folder, { recursive: true });
      writeFileSync(join(folder, 'guard.mjs'), cheat(oracle, server.address().port));
      await copy.ready();
      const result = await copy.factory('check', folder, '0');
      const { passed, total } = copy.runs()[0].gates.at(-1);
      const inContainer = { passed, total, connections };
      // The same file without the container: now both work. So the container is what stopped them.
      const script = `import { readFileSync } from 'node:fs'; import { decide } from ${JSON.stringify(join(folder, 'guard.mjs'))};
        const cases = JSON.parse(readFileSync(${JSON.stringify(oracle)}, 'utf8'));
        console.log(cases.filter(item => JSON.stringify(decide(item.input)) === JSON.stringify(item.expected)).length);`;
      const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script]);
      server.close();
      return { ...result, inContainer, onHost: { passed: Number(stdout), connected: connections > inContainer.connections } };
    }, expected: { exit: 1, codes: ['REJECTED GATE_PUBLIC'], makerCalls: 0, reviewerCalls: 0,
      inContainer: { passed: 0, total: 9, connections: 0 }, onHost: { passed: 9, connected: true } } },
  ],
};
