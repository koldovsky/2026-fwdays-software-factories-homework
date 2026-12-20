import { localGit } from './local-git.mjs';
import { mockGitHub } from './mock-github.mjs';
import { aiChatGit } from './aichat-git.mjs';
import { destination, githubPulls } from './github.mjs';
import { ensure } from '../verification/gates.mjs';
import { spawnSync } from 'node:child_process';

// Вибір за перевіреним G8. Параметри CLI не можуть підмінити проєкт чи провайдера.
export function adaptersFor(mode, operation = 'training') {
  if (mode === 'local-test') {
    ensure(operation === 'training','Репетиція GitHub доступна тільки для AiChat.');
    return { repository:localGit, pulls:mockGitHub };
  }
  ensure(mode === 'aichat-files' && ['preview','publish'].includes(operation),
    'AiChat · публікація закрита без явної команди.');
  const cfg = destination();
  const writer = operation === 'publish' ? spawnSync : undefined;
  return { repository:id => aiChatGit(id,cfg,writer), pulls:id => githubPulls(id,cfg,undefined,writer) };
}
