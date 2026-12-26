import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const task = readFileSync(new URL('../target/task.md', import.meta.url), 'utf8');
const approval = JSON.parse(readFileSync(new URL('../approvals/requirement.json', import.meta.url), 'utf8'));
const sha256 = value => createHash('sha256').update(value).digest('hex');

export const good = { task };
export const bad = { task: `${task}\n\nДодаткова вимога: показувати прогноз на 20 років.` };

export function check(job, data) {
  const submittedTask = typeof data?.task === 'string' ? data.task : '';
  const jobTask = typeof job?.task === 'string' ? job.task : '';
  const actualSha = sha256(submittedTask);
  const jobTaskSha = sha256(jobTask);
  const failures = [];

  if (job?.id !== approval.id) failures.push('інший ID задачі');
  if (job?.sha !== approval.sha256) failures.push('SHA в завданні не збігається з погодженим');
  if (jobTaskSha !== approval.sha256) failures.push('текст завдання змінився після погодження');
  if (actualSha !== approval.sha256) failures.push('переданий текст не відповідає погодженій версії');
  if (submittedTask !== jobTask) failures.push('текст у запуску не збігається із завданням');
  if (typeof job?.run !== 'string' || job.run.length === 0) failures.push('немає ID запуску');

  return {
    ok: failures.length === 0,
    reason: `${approval.id} · фактичний SHA ${actualSha.slice(0, 12)}, погоджений ${approval.sha256.slice(0, 12)} — ${failures.join('; ') || 'версія погоджена'}`,
  };
}
