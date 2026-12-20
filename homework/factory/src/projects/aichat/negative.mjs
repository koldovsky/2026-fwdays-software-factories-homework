import { join, dirname } from 'node:path';
import { cloneAt, binaryPatch } from '../../workspace/git.mjs';
import { read } from '../../workspace/files.mjs';
import { ensure, sha256 } from '../../verification/gates.mjs';
import { component, newTest } from './files-cases.mjs';
import { materialize } from './candidate.mjs';
import { browserCheck } from './checker.mjs';

// Тільки окремий клон. Зміна тестів або підміна очікуваного результату заборонені.
export function lexical(source) {
  let edits = 0;
  const changed = source.replace(/\b([\w$]+(?:\.[\w$]+)*\.size)\s*-\s*([\w$]+(?:\.[\w$]+)*\.size)\b/g,
    (_, left, right) => {
      edits++;
      return 'String(' + left + ').localeCompare(String(' + right + '))';
    });
  ensure(edits >= 1 && edits <= 2, 'BLOCKED · потрібен огляд компаратора для негативного контролю.');
  return changed;
}

export function negative(repo, target, context, cases, identity) {
  const temp = dirname(repo.cwd);
  const cwd = join(temp, 'negative');
  cloneAt(repo.cwd, context.baseSha, cwd);
  const proposal = { component: lexical(read(join(target,component)).toString()),
    test: read(join(target,newTest)).toString() };
  const copy = materialize(repo,cwd,context.baseSha,JSON.stringify(proposal));
  const patch = binaryPatch(cwd,context.baseSha,join(temp,'negative.index')).toString();
  const check = { ...identity, gate: 'G4', candidateHash: copy.candidateHash };
  const { verdict } = browserCheck({ ...repo, ...copy, cwd },context.image,play => play(check,cases));
  const row = verdict.rows.find(r => r.id === 'bytes');
  ensure(copy.candidateHash !== identity.candidateHash && verdict.status === 'FAILED' && !row.passed
    && row.actual[1].names.join() === 'b.txt,a.txt,c.txt' && row.expected[1].names.join() === 'a.txt,c.txt,b.txt',
  'BLOCKED · не підтверджено помилку текстового порівняння.');
  return { patch, evidence: { ...check, source: 'controller-negative-copy', originalHash: identity.candidateHash,
    mutation: 'numeric subtraction → lexical comparison', patchHash: sha256(patch), verdict } };
}
