import { spawnSync } from 'node:child_process';
import { deserialize, serialize } from 'node:v8';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { root, limits, stopPath } from '../../runs/budget.mjs';
import { workspaceEnv } from '../../workspace/git.mjs';
import { ensure, sha256 } from '../../verification/gates.mjs';
import { read } from '../../workspace/files.mjs';

const { ProgramFiles, ProgramData } = process.env;
const options = { windowsHide: true, shell: false, env: { ...workspaceEnv(), ProgramFiles, ProgramData }, maxBuffer: 8 * 1024 * 1024 };
function docker(args, { input, cwd, timeout = limits().checkMs, optional = false } = {}) {
  ensure(!existsSync(stopPath), 'STOP активний.');
  const request = { program: 'docker', args, options: { ...options, cwd, input, timeout, encoding: 'utf8' },
    deadline: Date.now() + timeout, owner: process.pid, dir: root };
  const child = spawnSync(process.execPath, [join(root,'src/runs/child.mjs')], {
    ...options, input: serialize(request), timeout: timeout + 8000, maxBuffer: 2 * options.maxBuffer + 65536 });
  ensure(child.status === 0, 'BLOCKED · Docker недоступний.');
  const result = deserialize(child.stdout);
  ensure(!result.code, 'BLOCKED · ' + result.code);
  ensure(optional || result.status === 0, 'BLOCKED · docker ' + args[0] + ' · exit ' + result.status);
  return result;
}

export function imageFor(repo, build = false) {
  if (build) docker(['build', '--progress=plain', '-t', repo.imageTag, '.'], { cwd: repo.deps });
  const id = docker(['image', 'inspect', repo.imageTag, '--format', '{{.Id}}']).stdout.trim();
  ensure(/^sha256:[a-f0-9]{64}$/.test(id), 'Зберіть образ через project baseline --build.');
  return id;
}

const inspectRuntime = String.raw`
  const fs = require('node:fs');
  const os = require('node:os');
  console.log(JSON.stringify({
    uid: process.getuid(), node: process.version, loopback: Object.values(os.networkInterfaces()).flat().every(a=>a.internal),
    fake: process.env.AICHAT_FAKE_AGENTS === '1', contracts: !!process.env.AICHAT_CONTRACT,
    localData: process.env.AICHAT_DATA_DIR === '/tmp/data', git: fs.existsSync('.git'),
    marker: fs.existsSync('/tmp/private-marker'), socket: fs.existsSync('/var/run/docker.sock'),
    source: fs.existsSync('packages/server/src/index.ts'),
    credentials: Object.keys(process.env).some(k=> /TOKEN|_KEY|AUTH|GIT_/.test(k))
  }));
`;

const loadFiles = String.raw`
  const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
  const files = JSON.parse(fs.readFileSync(0, 'utf8'));
  for (const {path:name, bytes, sha256} of files) {
    if (!/^(packages\/(web|server|shared)\/|tsconfig\.base\.json$)/.test(name)
        || name.split('/').some(part => ['', '.', '..', 'node_modules', '.git'].includes(part))) throw Error('path');
    if (bytes !== undefined) {
      fs.mkdirSync(path.dirname(name), { recursive: true });
      fs.writeFileSync(name, Buffer.from(bytes, 'base64'), {flag:'wx'});
    }
    if (crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex') !== sha256) throw Error('file');
  }
  console.log(files.length);
`;

export function verifyContainer(info, image, network) {
  const host = info.HostConfig;
  ensure(info.Image === image && info.Config.User === '1001:1001' && host.NetworkMode === network
    && host.Privileged === false && !host.Binds?.length && !host.CapAdd?.length
    && host.CapDrop?.includes('ALL') && host.SecurityOpt?.includes('no-new-privileges')
    && !Object.keys(host.PortBindings ?? {}).length && !host.PublishAllPorts
    && host.PidMode !== 'host' && host.IpcMode !== 'host'
    && info.Mounts.every(m => m.Type === 'tmpfs' && m.Destination === '/tmp')
    && Object.keys(host.Tmpfs ?? {}).length === 1 && host.Tmpfs['/tmp']?.includes('nodev')
    && host.PidsLimit === 512 && host.Memory === 5 * 1024 ** 3 && host.NanoCpus === 4e9,
  'BLOCKED · конфігурація контейнера відрізняється від погодженої.');
}

export function withContainers(repo, image, fn) {
  ensure(/^sha256:[a-f0-9]{64}$/.test(image), 'Потрібний SHA-256 образу.');
  const ids = [];
  function start(role, network) {
    const name = 'factory-aichat-' + role + '-' + randomUUID();
    const id = docker(['create', '--pull=never', '--init', '--name', name, '--label', 'factory.checks=aichat',
      '--network', network, '--user', '1001:1001', '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--pids-limit=512', '--memory=5g', '--cpus=4', '--shm-size=512m',
      '--tmpfs', '/tmp:rw,nosuid,nodev,size=768m,mode=1777', image, 'node', '-e', 'setTimeout(()=>{},3600000)']).stdout.trim();
    ensure(/^[0-9a-f]{64}$/.test(id), 'Docker ID.');
    ids.push(id);
    const [info] = JSON.parse(docker(['inspect', '--type=container', id]).stdout);
    verifyContainer(info, image, network);
    docker(['start', id]);
    return id;
  }
  try {
    const app = start('app', 'none');
    const checker = start('checker', 'container:' + app);
    const execute = (id, args, opts) => docker(['exec', '-i', id, ...args], opts);
    const javascript = (id, source, input) => execute(id, ['node', '-e', source], { input }).stdout.trim();
    const files = repo.files.filter(f => f.path.startsWith('packages/') || f.path === 'tsconfig.base.json')
      .map(f => ({ ...f, bytes: repo.digest[f.path] ? undefined : read(join(repo.cwd, f.path)).toString('base64') }));
    const count = javascript(app, loadFiles, JSON.stringify(files));
    ensure(Number(count) === files.length, 'Не всі файли відтворено.');
    javascript(checker, "require('node:fs').writeFileSync('/tmp/private-marker', 'checker')");
    const checks = [app, checker].map(id => JSON.parse(javascript(id, inspectRuntime)));
    const validated = checks.every(r => r.uid === 1001 && r.loopback && r.fake && !r.contracts && r.localData
      && !r.git && !r.socket && !r.credentials) && !checks[0].marker && checks[1].marker && checks[0].source && !checks[1].source;
    ensure(validated, 'BLOCKED · не підтверджено ізоляцію Docker.');
    const pnpm = execute(app, ['pnpm', '--version']).stdout.trim();
    ensure(pnpm === '11.3.0', 'Невідома версія pnpm.');
    return fn({
      isolation: { app: checks[0], checker: checks[1], files: files.length, pnpm, image,
        hostMounts: 0, publishedPorts: 0, privileges: 'no-new-privileges', capabilities: 'none' },
      run(args) {
        const start = Date.now();
        const result = execute(app, ['pnpm', ...args], { optional: true });
        return { command: ['pnpm', ...args], durationMs: Date.now() - start, exitCode: result.status,
          output: result.stdout + result.stderr, hash: sha256(result.stdout + result.stderr) };
      },
      inspect: source => javascript(app, source),
      smoke() {
        docker(['exec','-d','-w','/app/packages/server',app,'node','--import','tsx','src/index.ts']);
        const code = read(join(import.meta.dirname, 'smoke.cjs')).toString();
        return JSON.parse(javascript(checker, code));
      },
    });
  } finally {
    const failed = [];
    for (const id of ids.reverse()) {
      const removed = spawnSync('docker', ['rm','-f',id], { ...options, timeout: 20000 });
      if (removed.status !== 0) failed.push(id);
    }
    ensure(!failed.length, 'Перевірте очищення контейнерів ' + failed.join(', '));
  }
}
