import { randomUUID } from 'node:crypto';
import { renameSync } from 'node:fs';
import { join } from 'node:path';
import { directory } from '../verification/control.mjs';
import { ensure, json } from '../verification/gates.mjs';
import { inspect } from '../storage/tasks.mjs';
import { read, save } from '../workspace/files.mjs';

// Віддалений стан імітуємо окремо від Task, включно з втратою відповіді після запису.
export function mockGitHub(id) {
  const dir = directory(['logs', 'integration', id]);
  const file = join(dir, 'pulls.json');
  const url = 'mock://github/' + id + '/pull/1';
  function find(branch) {
    if (!inspect(file)) return null;
    const rows = JSON.parse(read(file));
    const row = rows[0];
    ensure(Array.isArray(rows) && rows.length === 1 && row.taskId === id && row.branch === branch
      && row.resultUrl === url && row.target === 'main' && ['OPEN', 'CLOSED', 'MERGED'].includes(row.status)
      && /^[a-f0-9]{40}$/.test(row.head), 'Неоднозначний або чужий PR.');
    return row;
  }
  function publish(target) {
    const existing = find(target.branch);
    if (existing?.head === target.head) return existing;
    ensure(existing ? existing.status === 'OPEN' && existing.head === target.parentHead : !target.parentHead,
      'Не можна оновити цей PR.');
    const row = { taskId: id, branch: target.branch, resultUrl: url, target: 'main', head: target.head, status: 'OPEN' };
    const tmp = join(dir, randomUUID() + '.tmp');
    save(tmp, json([row]));
    renameSync(tmp, file);
    return row;
  }
  return { find, publish };
}
