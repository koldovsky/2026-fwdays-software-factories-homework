// Candidate code runs only here: a one-shot container without network, with one read-only mount.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

const MAX_OUTPUT = 1024 * 1024;
const folders = [...(process.env.PATH ?? '').split(delimiter), join(homedir(), '.docker', 'bin'), '/usr/local/bin', '/opt/homebrew/bin'];
const docker = folders.map(folder => join(folder, 'docker')).find(path => existsSync(path)) ?? 'docker';
// Docker looks for its credential helper on PATH, next to its own binary.
const env = { ...process.env, PATH: `${dirname(docker)}${delimiter}${process.env.PATH ?? ''}` };

export const imageReady = image => spawnSync(docker, ['image', 'inspect', image], { env, stdio: 'ignore' }).status === 0
  || spawnSync(docker, ['pull', '--quiet', image], { env, stdio: 'ignore', timeout: 300_000 }).status === 0;

const runner = entry => `
import * as product from '/c/${entry}';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
const answers = JSON.parse(readFileSync(0, 'utf8')).map(input => {
  try {
    const answer = product.decide(input);
    // JSON turns NaN into null and drops undefined, so a changed answer must not look like the expected one.
    return isDeepStrictEqual(JSON.parse(JSON.stringify(answer) ?? 'null'), answer) ? answer : { thrown: 'NotJson' };
  } catch (error) { return { thrown: error?.name ?? 'unknown' }; }
});
process.stdout.write(JSON.stringify(answers));`;

// Resolves to the list of answers, or to null when the container gave no complete answer.
export function runInContainer({ dir, entry, image, inputs, seconds }) {
  return new Promise(done => {
    const name = `own-factory-${randomUUID()}`;
    const child = spawn(docker, ['run', '--rm', '-i', '--init', '--name', name, '--network', 'none', '--read-only', '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges', '--pids-limit', '64', '--memory', '256m', '--cpus', '1',
      // Not root. On Linux this is also what lets the process read a folder that only its owner may read.
      ...(process.getuid ? ['--user', `${process.getuid()}:${process.getgid()}`] : []),
      '--mount', `type=bind,source=${dir},target=/c,readonly`, image,
      // The limit is inside the container, so it holds even when this process or the Docker client is gone.
      'timeout', '-s', 'KILL', String(seconds), 'node', '--input-type=module', '-e', runner(entry)],
    { env, stdio: ['pipe', 'pipe', 'ignore'] });
    let output = '';
    let killed = false;
    // Killing the client would leave the container alive, so the container itself is killed.
    const kill = () => { killed = true; spawnSync(docker, ['kill', name], { env, stdio: 'ignore' }); };
    const deadline = setTimeout(kill, (seconds + 5) * 1000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', text => { output += text; if (output.length > MAX_OUTPUT && !killed) kill(); });
    child.on('error', () => { clearTimeout(deadline); done(null); });
    child.stdin.on('error', () => { /* the container ended before it read the inputs */ });
    child.stdin.end(JSON.stringify(inputs));
    child.on('close', code => {
      clearTimeout(deadline);
      if (killed || code !== 0) return done(null);
      try { done(JSON.parse(output)); } catch { done(null); }
    });
  });
}
