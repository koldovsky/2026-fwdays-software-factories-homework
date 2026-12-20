import { join } from 'node:path';
import { command, checkpoint } from '../../runs/budget.mjs';
import { workspaceEnv } from '../../workspace/git.mjs';
import { read } from '../../workspace/files.mjs';
import { ensure, assess } from '../../verification/gates.mjs';
import { verifyContainer, withContainers } from './docker.mjs';

function docker(args, input) {
  const result = command('docker', args, { env: { ...workspaceEnv(), ProgramFiles: process.env.ProgramFiles,
    ProgramData: process.env.ProgramData }, input, encoding: 'utf8', windowsHide: true,
    timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
  ensure(result.status === 0, 'BLOCKED · Playwright · ' + args[0] +
    (result.stderr?.includes('TimeoutError') ? ' · timeout' : ''));
  return result.stdout.trim();
}

// Встановлюємо належність пари до запуску до збірки. Усі параметри docker задає контролер.
function findChecker(env, image) {
  const hostname = env.inspect("console.log(require('node:os').hostname())");
  ensure(/^[a-f0-9]{12}$/.test(hostname), 'BLOCKED · hostname.');
  const ids = docker(['ps','--no-trunc','--filter','label=factory.checks=aichat','--format','{{.ID}}']).split('\n');
  ensure(ids.length >= 2 && ids.every(id => /^[a-f0-9]{64}$/.test(id)), 'BLOCKED · Docker pair.');
  const app = ids.find(id => id.startsWith(hostname));
  ensure(app, 'BLOCKED · app ID.');
  const network = 'container:' + app;
  const pair = JSON.parse(docker(['inspect','--type=container',...ids]));
  const matches = pair.filter(info => info.HostConfig.NetworkMode === network);
  ensure(matches.length === 1, 'BLOCKED · checker ID.');
  verifyContainer(matches[0], image, network);
  return matches[0].Id;
}

export function browserCheck(repo, image, fn) {
  return withContainers(repo, image, env => {
    const id = findChecker(env, image);
    const built = env.run(['--filter','@aichat/web','build']);
    ensure(built.exitCode === 0, 'BLOCKED · browser build.');
    const { screenshot, ...smoke } = env.smoke();
    const script = read(join(import.meta.dirname, 'browser.cjs')).toString();
    const play = (identity, cases) => {
      checkpoint();
      const inputs = cases.map(c => c.input);
      const frames = JSON.parse(docker(['exec','-i',id,'node','-e',script], JSON.stringify(inputs)));
      ensure(Array.isArray(frames) && frames.length === cases.length, 'BLOCKED · incomplete browser report.');
      const results = frames.map((actual, i) => ({ id: cases[i].id, actual }));
      const verdict = assess({ identity, results }, identity, cases);
      ensure(['PASSED','FAILED'].includes(verdict.status), 'BLOCKED · incomplete browser evidence.');
      return { verdict, results };
    };
    return fn(play, smoke);
  });
}
