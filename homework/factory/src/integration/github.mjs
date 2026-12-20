import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { root, stopPath } from '../runs/budget.mjs';
import { ensure } from '../verification/gates.mjs';
import { read } from '../workspace/files.mjs';

export const program = process.platform === 'win32'
  ? join(process.env.ProgramFiles, 'GitHub CLI', 'gh.exe') : 'gh';

export function githubEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(systemroot|windir|temp|tmp|home|userprofile|appdata|localappdata|path|gh_config_dir|gh_token|github_token)$/i.test(key)));
  env.GH_PROMPT_DISABLED = '1';
  env.GH_NO_UPDATE_NOTIFIER = '1';
  return env;
}

export const getGitHub = (path, execute = spawnSync) => request(path,execute);

function request(path, execute, payload) {
  ensure(!existsSync(stopPath), 'STOP активний.');
  const method = payload ? 'POST' : 'GET';
  const args = ['api','--hostname','github.com','--method',method,path];
  if (payload) args.push('--input','-');
  const r = execute(program,args,{ env:githubEnv(), cwd:root, shell:false, windowsHide:true, encoding:'utf8',
    timeout:20000, maxBuffer:4*1024*1024, input:payload && JSON.stringify(payload),
    stdio:[payload ? 'pipe' : 'ignore','pipe','pipe'] });
  if (r.error?.code === 'ENOENT') throw new Error('GitHub CLI не знайдено.');
  let data;
  try { data = JSON.parse(r.stdout); } catch { /* Не виводимо відповідь або stderr. */ }
  if (r.status !== 0) {
    if (path.includes('/rules/branches/') && data?.status === '403'
        && data.message?.startsWith('Upgrade to GitHub Pro')) return null;
    const status = /^\d{3}$/.test(data?.status) ? ' · HTTP ' + data.status : '';
    const reason = payload ? 'POST не підтверджено' : 'GET не виконано';
    throw new Error('GitHub ' + reason + status + '. Перевірте gh auth status і повторіть команду.');
  }
  ensure(data && typeof data === 'object', 'GitHub · немає підтвердженої відповіді.');
  return data;
}

export function destination() {
  const cfg = JSON.parse(read(join(root,'config','aichat-github.json')));
  ensure(/^[a-z\d-]+\/[a-z\d_.-]+$/i.test(cfg.repository) && cfg.repository.split('/')[0] === cfg.login
    && Number.isSafeInteger(cfg.repositoryId) && Number.isSafeInteger(cfg.userId) && cfg.base === 'main',
  'Некоректна конфігурація GitHub для AiChat.');
  return cfg;
}

export function readRepository(cfg, get) {
  const user = get('user');
  ensure(user.login === cfg.login && user.id === cfg.userId, 'Інший активний обліковий запис gh.');
  const remote = get('repos/' + cfg.repository);
  ensure(remote.full_name === cfg.repository && remote.id === cfg.repositoryId
    && remote.private === true && remote.default_branch === cfg.base && remote.archived === false
    && remote.disabled === false && remote.permissions?.pull === true,
  'GitHub · змінився репозиторій, права читання або цільова гілка.');
  return remote;
}

export function githubPulls(id, cfg = destination(), get = getGitHub, writer) {
  ensure(/^TASK-\d{3,}$/.test(id), 'Некоректний ID публікації.');
  const branch = 'factory/' + id;
  const repo = 'repos/' + cfg.repository;
  function access(base) {
    const remote = readRepository(cfg,get);
    ensure(remote.permissions?.push === true
      && remote.has_pull_requests === true && remote.pull_request_creation_policy === 'all',
    'GitHub · не підтверджено права читання, push або відкриття PR.');
    const main = get(repo + '/git/ref/heads/main');
    ensure(main.ref === 'refs/heads/main' && main.object?.type === 'commit' && main.object.sha === base,
      'GitHub main не збігається з базою G8. Потрібен перегляд бази.');
    const rules = get(repo + '/rules/branches/' + encodeURIComponent(branch));
    ensure(rules === null || (Array.isArray(rules) && rules.length === 0),
      'Для гілки діють правила GitHub. Потрібен окремий перегляд.');
    return { ...cfg, private:true, pull:true, push:true, pullRequests:true,
      branchRules:rules === null ? 'unavailable-plan' : 'none' };
  }
  function find(name, expected) {
    ensure(name === branch, 'Інша гілка GitHub.');
    const rows = get(repo + '/pulls?state=all&head=' + encodeURIComponent(cfg.login + ':' + branch) + '&per_page=2');
    ensure(Array.isArray(rows) && rows.length <= 1,'Неоднозначний список PR.');
    if (!rows.length) return null;
    const [pr] = rows;
    ensure(pr.head?.repo?.id === cfg.repositoryId && pr.base?.repo?.id === cfg.repositoryId
      && pr.base.ref === cfg.base && pr.head.ref === branch && /^[a-f0-9]{40}$/.test(pr.head.sha)
      && ['open','closed'].includes(pr.state) && Number.isSafeInteger(pr.number) && pr.number > 0,
    'Сторонній PR або інша ціль.');
    const resultUrl = 'https://github.com/' + cfg.repository + '/pull/' + pr.number;
    if (expected) {
      ensure(pr.html_url === resultUrl && pr.user?.id === cfg.userId && pr.draft === false
        && pr.base.sha === expected.base && pr.head.sha === expected.head && pr.title === expected.title
        && pr.body?.replaceAll('\r\n','\n').trimEnd() === expected.body.trimEnd(),
      'GitHub · автор, SHA або вміст PR не відповідає публікації.');
    }
    return { taskId:id, branch, target:cfg.base, head:pr.head.sha, resultUrl,
      status:pr.merged_at ? 'MERGED' : pr.state.toUpperCase() };
  }
  function checkBranch(expected) {
    const refs = get(repo + '/git/matching-refs/heads/factory');
    ensure(Array.isArray(refs) && refs.every(r => typeof r.ref === 'string' && r.ref.startsWith('refs/heads/')),
      'GitHub · не підтверджено перелік гілок.');
    const target = 'refs/heads/' + branch.toLowerCase();
    const exact = refs.filter(r => r.ref === 'refs/heads/' + branch);
    ensure(exact.length <= 1 && !refs.some(({ref,object}) => {
      if (expected && ref === 'refs/heads/' + branch && object?.type === 'commit' && object.sha === expected.head) return false;
      const other = ref.toLowerCase();
      return other === target || target.startsWith(other + '/') || other.startsWith(target + '/');
    }), 'Гілка GitHub вже існує або її ім’я конфліктує. Перезапис заборонено.');
    if (!exact.length) return false;
    const commit = get(repo + '/git/commits/' + expected.head);
    ensure(commit.sha === expected.head && commit.tree?.sha === expected.tree
      && commit.parents?.length === 1 && commit.parents[0].sha === expected.base,
    'GitHub · дерево або батьківський коміт не збігається з G8.');
    return true;
  }
  function publish(target, draft) {
    ensure(target.branch === branch && cfg.base === 'main','Невірна ціль PR.');
    const created = request(repo + '/pulls',writer,{head:branch,base:cfg.base,
      title:draft.title,body:draft.body,draft:false});
    ensure(Number.isSafeInteger(created.number) && created.number > 0,'Створення PR не підтверджено.');
    return 'https://github.com/' + cfg.repository + '/pull/' + created.number;
  }
  return { access, find, checkBranch, ...(writer ? { publish } : {}) };
}
