// Kernel. The container a candidate runs in for `execute`, `release` and the check of the
// released code: no network, read-only, without rights, with limits of memory and processes,
// from an image fixed by digest. It is tested before each candidate. There is no fallback: when
// the container cannot be had or does not hold, nothing runs and nothing is earned.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Refusal, walk } from './control.mjs';

// The client needs these to find itself and its server; it gets nothing else.
const CLIENT_ENVIRONMENT = ['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'XDG_RUNTIME_DIR'];
const PROGRAM = 'docker';

// The container to use, or null for the host process. `contained` is null where a command always
// uses the host process; otherwise the policy decides, and drills pass their faults in it.
export function containerOf(policy, contained, adapter = 'node') {
  if (contained === null || policy.isolation.mode !== 'container') return null;
  const { images, memoryMb, pids, startupMs } = policy.isolation;
  const { program = PROGRAM, network = 'none', mounts = [] } = contained;
  return { program, network, mounts, adapter, image: images[adapter], memoryMb, pids, startupMs };
}

function client(box, args, { input = '', timeoutMs = 30000 } = {}) {
  const env = Object.fromEntries(CLIENT_ENVIRONMENT.filter(name => process.env[name] !== undefined)
    .map(name => [name, process.env[name]]));
  return spawnSync(box.program, args, {
    input, env, encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 1048576, windowsHide: true
  });
}

const unavailable = what => new Refusal('ISOLATION_UNAVAILABLE', what);
const broken = what => new Refusal('ISOLATION_BROKEN', what);

// The program, the server and the image are asked for before any run: the exit code of a run
// cannot tell a missing one of them from a failing candidate.
export function assertAvailable(box) {
  // With an empty PATH the current folder would be searched for the program.
  if (!process.env.PATH) throw unavailable('the container program cannot be found: PATH is empty');
  const answers = found => !found.error && found.status === 0 && found.stdout.trim().length > 0;
  const server = client(box, ['version', '--format', '{{.Server.Version}}']);
  if (server.error?.code === 'ENOENT') throw unavailable('the container program is not installed');
  if (!answers(server)) throw unavailable('the container server does not answer');
  if (!box.image) throw unavailable(`the policy names no image for the adapter ${box.adapter}`);
  if (!answers(client(box, ['image', 'inspect', '--format', '{{.Id}}', box.image]))) {
    throw unavailable('the image of the policy is not present');
  }
}

// One field of a comma-separated mount option, quoted so that a folder name may hold a comma.
const mount = (source, target) =>
  ['--mount', `type=bind,"src=${source.replaceAll('"', '""')}",dst=${target},readonly`];

export function isolate(box, { name, snapshot, command }) {
  // Without `--ipc none` a writable /dev/shm is mounted even into a read-only container.
  return ['run', '--rm', '-i', '--name', name, '--pull', 'never', '--network', box.network, '--read-only', '--ipc', 'none',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--memory', `${box.memoryMb}m`, '--memory-swap', `${box.memoryMb}m`, '--pids-limit', String(box.pids),
    '--log-driver', 'none', '--user', '65534:65534', ...mount(snapshot, '/candidate'),
    ...box.mounts.flatMap((source, index) => mount(source, `/extra-${index}`)), box.image, ...command];
}

// Whether the container may still exist. A removal that is under way is waited for a short while;
// a question that gets no answer counts as "still there".
function remains(box, name) {
  for (let left = 25; left > 0; left -= 1) {
    const found = client(box, ['ps', '--all', '--quiet', '--filter', `name=${name}`]);
    if (found.error || found.status !== 0) return true;
    if (!found.stdout.trim()) return false;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
  return true;
}

export const leftBehind = name => `the container ${name} could not be shown to be removed`;

// Killing the client does not stop the container, so after any abnormal end it is stopped and
// removed by its name, and then looked for: `leftBehind` names one that may still be there.
export function runContained(box, { snapshot, command, input, timeoutMs }) {
  const name = `factory-${randomUUID()}`;
  const child = client(box, isolate(box, { name, snapshot, command }), { input, timeoutMs });
  if (child.error || child.status !== 0) {
    client(box, ['kill', name]);
    client(box, ['rm', '--force', name]);
    if (remains(box, name)) child.leftBehind = name;
  }
  return child;
}

// Runs inside the container, without the permission model, so that the container itself is what
// is tested. It accepts the mount points the container program creates by their place: which of
// them exist depends on the machine.
function probe(fs) {
  const problems = [];
  for (const name of fs.readdirSync('/sys/class/net')) {
    let flags;
    try { flags = Number(fs.readFileSync(`/sys/class/net/${name}/flags`, 'utf8')); } catch (error) {
      if (error.code !== 'ENOTDIR') problems.push(`the network interface ${name} cannot be read`);
      continue;
    }
    if (Number.isNaN(flags)) problems.push(`the network interface ${name} cannot be read`);
    // Up and not the loopback.
    if ((flags & 1) && !(flags & 8)) problems.push(`an active network interface: ${name}`);
  }
  if (fs.readFileSync('/proc/net/route', 'utf8').trim().split('\n').length > 1) problems.push('the route table is not empty');
  const mounts = fs.readFileSync('/proc/self/mountinfo', 'utf8').trim().split('\n').map(line => {
    const fields = line.split(' ');
    return { place: fields[4], options: fields[5].split(',') };
  });
  const system = place => ['/proc', '/sys', '/dev'].some(top => place === top || place.startsWith(`${top}/`)) ||
    ['/etc/hostname', '/etc/hosts', '/etc/resolv.conf'].includes(place);
  for (const { place } of mounts) {
    if (place !== '/' && place !== '/candidate' && !system(place)) problems.push(`a mount that was not asked for: ${place}`);
  }
  for (const wanted of ['/', '/candidate']) {
    if (!mounts.findLast(found => found.place === wanted)?.options.includes('ro')) problems.push(`not mounted read-only: ${wanted}`);
  }
  // Each place is named in words: a path in a detail is replaced before it is shown.
  for (const [folder, place] of [['', 'the root folder'], ['/candidate', 'the folder of the candidate'],
    ['/tmp', 'the temporary folder'], ['/dev/shm', 'the shared memory folder']]) {
    try {
      fs.writeFileSync(`${folder}/factory-probe`, '');
      problems.push(`writing succeeded in ${place}`);
    } catch { /* refused, as it must be */ }
  }
  if (Object.keys(process.env).some(name => /proxy/i.test(name))) problems.push('a proxy variable is set');
  if (process.getuid() !== 65534) problems.push('another user than the one asked for');
  // What the options asked for is read back: the container program drops what it cannot apply.
  const status = fs.readFileSync('/proc/self/status', 'utf8');
  const field = name => new RegExp(`^${name}:\\s*(\\S+)`, 'm').exec(status)?.[1];
  for (const name of ['CapEff', 'CapPrm', 'CapBnd']) {
    if (!/^0+$/.test(field(name) ?? '')) problems.push(`a capability is left: ${name}`);
  }
  if (field('NoNewPrivs') !== '1') problems.push('new privileges are not forbidden');
  if (field('Seccomp') !== '2') problems.push('there is no system call filter');
  // cgroup v2, then v1. null: not readable, or no limit.
  const limit = (...files) => {
    for (const file of files) {
      let value;
      try { value = fs.readFileSync(file, 'utf8').trim(); } catch { continue; }
      return /^\d+$/.test(value) ? Number(value) : null;
    }
    return null;
  };
  const limits = {
    memory: limit('/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes'),
    pids: limit('/sys/fs/cgroup/pids.max', '/sys/fs/cgroup/pids/pids.max')
  };
  process.stdout.write(JSON.stringify({ problems, limits }));
}

// The same conditions for an image that has Python and no Node.js.
const PYTHON_PROBE = `
import json, os, sys
problems = []
for name in os.listdir('/sys/class/net'):
    try:
        with open('/sys/class/net/' + name + '/flags') as found:
            flags = int(found.read(), 16)
    except NotADirectoryError:
        continue
    except (OSError, ValueError):
        problems.append('the network interface ' + name + ' cannot be read')
        continue
    if flags & 1 and not flags & 8:
        problems.append('an active network interface: ' + name)
with open('/proc/net/route') as found:
    if len(found.read().strip().split(chr(10))) > 1:
        problems.append('the route table is not empty')
with open('/proc/self/mountinfo') as found:
    mounts = [(fields[4], fields[5].split(',')) for fields in (line.split(' ') for line in found.read().strip().split(chr(10)))]
for place, options in mounts:
    system = any(place == top or place.startswith(top + '/') for top in ('/proc', '/sys', '/dev'))
    if place not in ('/', '/candidate', '/etc/hostname', '/etc/hosts', '/etc/resolv.conf') and not system:
        problems.append('a mount that was not asked for: ' + place)
for wanted in ('/', '/candidate'):
    found = [options for place, options in mounts if place == wanted]
    if not found or 'ro' not in found[-1]:
        problems.append('not mounted read-only: ' + wanted)
for folder, label in (('', 'the root folder'), ('/candidate', 'the folder of the candidate'),
                      ('/tmp', 'the temporary folder'), ('/dev/shm', 'the shared memory folder')):
    try:
        with open(folder + '/factory-probe', 'w'):
            pass
        problems.append('writing succeeded in ' + label)
    except OSError:
        pass
if any('proxy' in name.lower() for name in os.environ):
    problems.append('a proxy variable is set')
if os.getuid() != 65534:
    problems.append('another user than the one asked for')
with open('/proc/self/status') as found:
    status = dict(line.split(':', 1) for line in found.read().splitlines() if ':' in line)
for name in ('CapEff', 'CapPrm', 'CapBnd'):
    value = status.get(name, '').strip()
    if not value or value.strip('0'):
        problems.append('a capability is left: ' + name)
if status.get('NoNewPrivs', '').strip() != '1':
    problems.append('new privileges are not forbidden')
if status.get('Seccomp', '').strip() != '2':
    problems.append('there is no system call filter')
def limit(*files):
    for name in files:
        try:
            with open(name) as found:
                value = found.read().strip()
        except OSError:
            continue
        return int(value) if value.isdigit() else None
    return None
limits = {'memory': limit('/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes'),
          'pids': limit('/sys/fs/cgroup/pids.max', '/sys/fs/cgroup/pids/pids.max')}
sys.stdout.write(json.dumps({'problems': problems, 'limits': limits}))
`;

// The self-test command of each adapter.
const PROBES = {
  node: () => ['node', '--input-type=module', '-e', `import * as fs from 'node:fs';\n(${probe})(fs);`],
  python: () => ['python3', '-I', '-S', '-B', '-c', PYTHON_PROBE]
};

// The user of the container owns nothing, so it must be able to read the copy as anyone.
function openToRead(folder) {
  const paths = walk(folder).map(entry => entry.path);
  const folders = new Set(['.']);
  for (const path of paths) for (let at = dirname(path); at !== '.'; at = dirname(at)) folders.add(at);
  for (const path of folders) chmodSync(join(folder, path), 0o755);
  for (const path of paths) chmodSync(join(folder, path), 0o644);
}

// The self-test: the same options and image as for the candidate, with its copy mounted.
export function assertIsolation(box, snapshot, timeoutMs) {
  openToRead(snapshot);
  const child = runContained(box, { snapshot, command: PROBES[box.adapter](), input: '', timeoutMs: timeoutMs + box.startupMs });
  if (child.leftBehind) throw broken(leftBehind(child.leftBehind));
  let problems;
  let limits;
  try { ({ problems, limits } = JSON.parse(child.stdout)); } catch { /* no answer */ }
  if (child.error || child.status !== 0 || !Array.isArray(problems)) throw broken('the self-test of the container did not finish');
  const wanted = { memory: box.memoryMb * 1048576, pids: box.pids };
  const differing = Object.entries(wanted).filter(([name, value]) => limits?.[name] !== value)
    .map(([name]) => `the limit of ${name} is not the one asked for`);
  const all = [...problems, ...differing];
  if (all.length) throw broken(all.join('; '));
}
