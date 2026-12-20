import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { git, head } from '../../workspace/git.mjs';
import { read, save, scan, fingerprint } from '../../workspace/files.mjs';
import { root } from '../../runs/budget.mjs';
import { inspect } from '../../storage/tasks.mjs';
import { ensure, sha256, json } from '../../verification/gates.mjs';

export const manifests = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
  ...['web','shared','server'].map(name => 'packages/' + name + '/package.json')];

export function profile() {
  const config = JSON.parse(read(join(root, 'config/aichat.json')));
  ensure(config.branch === 'main' && /^[a-f0-9]{40}$/.test(config.baseSha)
    && config.packageManager === 'pnpm@11.3.0' && config.browser === '1.64.1', 'Перевірте config/aichat.json.');
  return config;
}

const query = (cwd, args) => git(cwd, ['--no-optional-locks', ...args]).toString();
export function original({ repository, branch, baseSha }) {
  ensure(inspect(join(repository, '.git'))?.isDirectory(), 'Не знайдено робочу теку AiChat.');
  const ref = query(repository, ['rev-parse', '--verify', 'refs/heads/' + branch]).trim();
  ensure(ref === baseSha, 'Змінився SHA main. Потрібен перегляд бази.');
  const status = query(repository, ['status', '--porcelain=v1', '--untracked-files=all', '-z']);
  const paths = query(repository, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  const hashes = paths.map(key => {
    const path = join(repository, key);
    return [key, inspect(path) ? sha256(read(path)) : null];
  });
  return { branch: query(repository, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), head: head(repository),
    baseSha, files: paths.length, filesHash: sha256(json(hashes)), statusHash: sha256(status),
    indexHash: sha256(read(join(repository, '.git/index'))) };
}

export function prepare(config, temp) {
  const { repository, baseSha, branch } = config;
  const cwd = join(temp, 'source');
  git(temp, ['clone', '--no-local', '--no-checkout', '--single-branch', '--no-tags', '--no-recurse-submodules',
    '--branch', branch, '--', resolve(repository), cwd]);
  git(cwd, ['remote', 'remove', 'origin']);
  const rows = query(cwd, ['ls-tree', '-r', '-z', baseSha]).split('\0').filter(Boolean);
  ensure(rows.every(r => /^100(644|755) blob /.test(r)) && !git(cwd, ['remote']).length
    && !inspect(join(cwd, '.git/objects/info/alternates')), 'Неприпустимий тип об’єкта або спільне сховище.');
  git(cwd, ['checkout', '--detach', baseSha]);
  ensure(head(cwd) === baseSha && !query(cwd, ['status', '--porcelain']), 'Підміна бази.');
  const { files, candidateHash } = fingerprint(cwd);
  const get = name => read(join(cwd, name));
  ensure(JSON.parse(get('package.json')).packageManager === config.packageManager
    && JSON.parse(get('packages/web/package.json')).devDependencies['@playwright/test'] === config.browser,
  'Версії pnpm або Playwright відрізняються від профілю.');
  const deps = join(temp, 'manifests');
  mkdirSync(deps);
  const digest = {};
  for (const name of manifests) {
    mkdirSync(dirname(join(deps, name)), { recursive: true });
    digest[name] = save(join(deps, name), get(name));
  }
  digest.Dockerfile = save(join(deps, 'Dockerfile'), read(join(import.meta.dirname, 'Dockerfile')));
  const imageTag = 'aichat-factory-deps:' + sha256(json(digest)).slice(0, 20);
  return { cwd, deps, imageTag, files, candidateHash, digest };
}

export async function inClone(fn, config = profile()) {
  const before = original(config);
  const parent = resolve(tmpdir());
  const dir = mkdtempSync(join(parent, 'factory-aichat-'));
  try {
    const repo = prepare(config, dir);
    const value = await fn(repo, before);
    ensure(fingerprint(repo.cwd).candidateHash === repo.candidateHash && head(repo.cwd) === config.baseSha,
      'Робочий клон змінився.');
    return value;
  } finally {
    ensure(dirname(dir) === parent && inspect(dir)?.isDirectory(), 'Підміна тимчасового каталогу.');
    scan(dir);
    rmSync(dir, { recursive: true, maxRetries: 3 });
    ensure(json(before) === json(original(config)), 'Стан оригіналу AiChat змінився під час перевірки.');
  }
}
