import { isDeepStrictEqual as equal } from 'node:util';
import { git, cloneAt } from '../workspace/git.mjs';
import { join } from 'node:path';
import { fingerprint } from '../workspace/files.mjs';
import { applySnapshot } from '../workspace/index.mjs';
import { ensure, sha256 } from '../verification/gates.mjs';
import { original, prepare, profile } from '../projects/aichat/source.mjs';
import { allowed, verifyScope } from '../projects/aichat/candidate.mjs';
import { temporary } from './local-git.mjs';
import { existsSync } from 'node:fs';
import { stopPath } from '../runs/budget.mjs';
import { githubEnv, program } from './github.mjs';

const text = (cwd,args) => git(cwd,args).toString().trim();

export function checkOrigin(cwd, repository) {
  const expected = 'https://github.com/' + repository + '.git';
  for (const flags of [[],['--push']]) {
    ensure(text(cwd,['remote','get-url',...flags,'--all','origin']) === expected,
      'AiChat · URL читання або публікації origin не відповідає закріпленому GitHub.');
  }
}

// Звіряємо також індекс, з якого Git створить дерево. G8 охоплює всі байти робочої копії.
export function stageCandidate(repo, data) {
  const { binding, ref, patch, context } = data;
  const { baseSha, candidateHash } = binding;
  const { cwd } = repo;
  ensure(repo.candidateHash === context.base.sourceHash && ref.baseSha === baseSha
    && ref.candidateHash === candidateHash && sha256(patch) === binding.patchHash,
  'AiChat · база або патч не відповідають G8.');
  applySnapshot(cwd,patch,ref);
  const scope = verifyScope(repo,cwd,baseSha);
  ensure(scope.candidateHash === candidateHash && equal([...allowed].sort(),[...context.allowedChanges].sort()),
    'AiChat · інший кандидат або межі змін.');
  const tree = text(cwd,['write-tree']);
  const changed = text(cwd,['diff','--no-ext-diff','--no-renames','--name-only',baseSha,tree,'--']).split('\n');
  ensure(equal(changed,scope.changed),'Git · склад дерева не відповідає G8.');
  for (const path of changed) {
    const blob = git(cwd,['cat-file','blob',tree + ':' + path]);
    ensure(sha256(blob) === scope.files.find(f => f.path === path)?.sha256,
      'Git · вміст індексу відрізняється від кандидата.');
  }
  const summary = text(cwd,['diff','--no-ext-diff','--numstat',baseSha,tree,'--']);
  return { tree, changed, summary };
}

// Однакові батько, дерево, автор, час Run і повідомлення дають той самий SHA після збою.
export function commitCandidate(cwd, cfg, target, timestamp, title) {
  const { branch, tree, base } = target;
  ensure(/^factory\/TASK-\d{3,}$/.test(branch) && /^[a-f0-9]{40}$/.test(tree)
    && /^[a-f0-9]{40}$/.test(base) && Number.isFinite(Date.parse(timestamp)), 'Некоректна ціль Git.');
  const email = cfg.userId + '+' + cfg.login + '@users.noreply.github.com';
  const head = git(cwd,['-c','user.name=' + cfg.login,'-c','user.email=' + email,
    'commit-tree',tree,'-p',base,'-m',title],{timestamp}).toString().trim();
  ensure(/^[a-f0-9]{40}$/.test(head),'Не вдалося створити коміт.');
  git(cwd,['branch',branch,head]);
  return head;
}

export function pushCandidate(cwd, cfg, target, execute) {
  ensure(!existsSync(stopPath),'STOP активний.');
  const ref = 'refs/heads/' + target.branch;
  ensure(/^factory\/TASK-\d{3,}$/.test(target.branch) && /^[a-f0-9]{40}$/.test(target.head)
    && text(cwd,['rev-parse','--verify',ref]) === target.head,'Інша гілка або коміт.');
  const helper = program.replaceAll('\\','/');
  ensure(!helper.includes("'"),'Неприпустимий шлях gh.');
  const r = execute('git',['-c','core.hooksPath=/dev/null','-c','http.followRedirects=false',
    '-c','credential.helper=','-c',"credential.helper=!'" + helper + "' auth git-credential",
    'push','--no-follow-tags','--recurse-submodules=no','https://github.com/' + cfg.repository + '.git',
    target.head + ':' + ref],{cwd,windowsHide:true,shell:false,timeout:60000,stdio:['ignore','pipe','pipe'],
    env:{...githubEnv(),GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',
      GIT_ALLOW_PROTOCOL:'https',GIT_TERMINAL_PROMPT:'0'}});
  ensure(r.status === 0,'GitHub · push не підтверджено. Перевірте доступ і повторіть команду для звірки гілки.');
}

// Після злиття локальна main може вже вказувати на новий коміт. Відтворюємо саме базу G8.
export function verifyPublishedTree(data, target) {
  const { repository } = profile();
  checkOrigin(repository,target.repository);
  temporary(temp => {
    const cwd = join(temp,'source');
    cloneAt(repository,data.binding.baseSha,cwd);
    const restored = stageCandidate({cwd,...fingerprint(cwd)},data);
    ensure(restored.tree === target.tree && equal(restored.changed,target.changed),
      'Дерево публікації або перелік файлів не відповідає G8.');
  });
}

export function aiChatGit(id, cfg, writer) {
  return {
    prepare(data, parentHead, use, title) {
      const config = profile();
      ensure(!parentHead && data.binding.taskId === id && data.binding.mode === 'aichat-files'
        && config.baseSha === data.binding.baseSha && config.branch === cfg.base, 'Інша ціль інтеграції.');
      checkOrigin(config.repository,cfg.repository);
      const before = original(config);
      try {
        return temporary(temp => {
          const repo = prepare(config,temp);
          const staged = stageCandidate(repo,data);
          const target = { branch:'factory/' + id, base:config.baseSha, ...staged,
            evidenceHash:data.binding.evidenceHash };
          if (!writer) return use(target);
          const head = commitCandidate(repo.cwd,cfg,target,data.run.finishedAt,title);
          const commit = { ...target, head, repository:cfg.repository, repositoryId:cfg.repositoryId };
          return use(commit,() => pushCandidate(repo.cwd,cfg,commit,writer));
        });
      } finally {
        ensure(equal(before,original(config)), 'Змінився оригінал AiChat під час репетиції.');
      }
    },
  };
}
