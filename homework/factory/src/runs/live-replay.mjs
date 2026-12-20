import { isDeepStrictEqual as equal } from 'node:util';
import { dirname, join } from 'node:path';
import { openControl, readSealedControl } from '../verification/control.mjs';
import { ensure, sha256 } from '../verification/gates.mjs';
import { inClone, prepare, profile } from '../projects/aichat/source.mjs';
import { locations, withBase } from '../integration/archive.mjs';
import { verifiedTask } from '../tasks/verified.mjs';
import { proof } from '../integration/proof.mjs';
import { inspect } from '../storage/tasks.mjs';
import { imageFor } from '../projects/aichat/docker.mjs';
import { browserCheck } from '../projects/aichat/checker.mjs';
import { allowed, verifyScope } from '../projects/aichat/candidate.mjs';
import { route } from '../projects/aichat/hybrid.mjs';
import { applySnapshot, verifySnapshot } from '../workspace/index.mjs';
import { cloneAt } from '../workspace/git.mjs';
import { read } from '../workspace/files.mjs';
import { root } from './budget.mjs';
import { get, report } from './manager.mjs';
import { suite } from './live-checks.mjs';

// Доказ відтворюємо з двох збережених патчів. Жодних нових викликів моделей і змін журналу.
export async function replayLive({ context, state, task }, attempt) {
  const { taskId, runId, baseSha, control, image } = context;
  ensure(state.status === 'PASSED' && attempt === state.attempt && equal(control,task.control),
    'Для порівняння G4 потрібна успішна спроба з чинним Control.');
  openControl(taskId,task);
  const cases = suite(readSealedControl(taskId,control),'public');
  const dir = 'attempt-' + attempt + '/';
  const evidence = report(runId,dir + 'evidence.json');
  const ref = evidence.snapshot;
  ensure(ref.candidateHash === state.candidateHash && evidence.controlHash === control.sha256,
    'Інший кандидат або Control.');
  async function replay(repo) {
    ensure(repo.candidateHash === context.base.sourceHash && imageFor(repo) === image,'Інше середовище.');
    const ws = { repository: repo.cwd, root, runId, baseSha, baselineHash:ref.baselineHash };
    function compare(cwd,candidateHash,status,rows) {
      const verified = verifyScope(repo,cwd,baseSha);
      const source = Object.fromEntries(allowed.map(path => [path,read(join(cwd,path)).toString()]));
      ensure(verified.candidateHash === candidateHash &&
        route({ ...context,changed:verified.changed,source }) === 'docker-relative','G1 BLOCKED.');
      const identity = { runId,taskId,attempt,gate:'G4',controlHash:control.sha256,candidateHash };
      const actual = browserCheck({ ...repo,...verified,cwd },image,play => play(identity,cases).verdict);
      ensure(actual.status === status && equal(actual.rows,rows),'Поведінка в браузері змінилась.');
      return 'G4 ' + actual.status + ' · ' + actual.passed + '/' + actual.total + ' · ' + candidateHash;
    }
    const lines = [runId + ' · повтор у Chromium · Control v' + control.version];
    if (evidence.negativeHash) {
      const copy = report(runId,dir + 'negative/G4.json');
      const patch = get(runId,dir + 'negative/changes.patch');
      ensure(copy.controlHash === control.sha256 && copy.originalHash === ref.candidateHash
        && copy.candidateHash === evidence.negativeHash && copy.patchHash === sha256(patch),
      'Інша негативна копія.');
      const cwd = join(dirname(repo.cwd),'negative');
      cloneAt(repo.cwd,baseSha,cwd);
      applySnapshot(cwd,patch,{ ...ref,candidateHash:copy.candidateHash });
      lines.push('Контрольний дефект · ' + compare(cwd,copy.candidateHash,'FAILED',copy.verdict.rows));
    }
    const result = await verifySnapshot(ws,ref,cwd =>
      compare(cwd,ref.candidateHash,'PASSED',report(runId,dir + 'comparison.json')),{ replay:true });
    lines.push('Кандидат · ' + result);
    return lines.join('\n');
  }
  if (task.status === 'COMPLETED' && !inspect(join(root,'workspaces',runId))) {
    const {binding} = proof(verifiedTask(taskId));
    ensure(binding.runId === runId && binding.baseSha === baseSha,'Інший архів Run.');
    return withBase(locations(binding).bundle,baseSha,(repository,temp)=>
      replay(prepare({...profile(),repository,baseSha},temp)));
  }
  return inClone(replay);
}
