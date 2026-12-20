import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { deserialize, serialize } from 'node:v8';
import { root, limits } from '../../runs/budget.mjs';
import { read, save, fingerprint } from '../../workspace/files.mjs';
import { inspect } from '../../storage/tasks.mjs';
import { ensure, sha256, json } from '../../verification/gates.mjs';
import { head, git } from '../../workspace/git.mjs';

// Локальні команди лише для початкового, переглянутого коміту. Нові патчі сюди не передаємо.
const reviewed = 'ff7649d6c5dde2d703e61f22a7722b73ddf51a59';
export function assertWindowsBase(repo) {
  ensure(process.platform === 'win32' && head(repo.cwd) === reviewed
    && !git(repo.cwd, ['status', '--porcelain', '--ignored', '-z']).length
    && fingerprint(repo.cwd).candidateHash === sha256(json(repo.files)),
  'Windows · неперевірений SHA або змінений клон.');
}

export function withWindowsBase(repo, fn) {
  assertWindowsBase(repo);
  const parent = resolve(tmpdir());
  const dir = mkdtempSync(join(parent, 'factory-win-'));
  try {
    const cwd = join(dir, 'project');
    const cli = join(process.env.APPDATA, 'npm', 'node_modules/pnpm/bin/pnpm.mjs');
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    save(join(bin, 'pnpm.cmd'), '@echo off\r\n"' + process.execPath + '" "' + cli + '" %*\r\n');
    const env = windowsEnvironment(dir, bin);
    function copy(file) {
      const data = read(join(repo.cwd, file.path));
      ensure(sha256(data) === file.sha256, 'Зміна перед копіюванням.');
      const dest = join(cwd, file.path);
      mkdirSync(dirname(dest), { recursive: true });
      save(dest, data);
    }
    for (const file of repo.files.filter(f => repo.digest[f.path])) copy(file);
    function run(args) {
      const start = Date.now();
      const timeout = limits().checkMs;
      const options = { cwd, env, encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 };
      const input = serialize({ program: process.execPath, args: [cli, ...args], options,
        deadline: start + timeout, owner: process.pid, dir: root });
      const child = spawnSync(process.execPath, [join(root, 'src/runs/child.mjs')], {
        input, env, windowsHide: true, timeout: timeout + 8000, maxBuffer: 2 * options.maxBuffer + 65536 });
      ensure(child.status === 0, 'Windows · pnpm недоступний.');
      const result = deserialize(child.stdout);
      ensure(!result.code, 'Windows · ' + result.code);
      const output = result.stdout + result.stderr;
      return { command: ['pnpm', ...args], durationMs: Date.now() - start, exitCode: result.status,
        output, hash: sha256(output) };
    }
    ensure(run(['--version']).output.trim() === '11.3.0', 'Потрібен pnpm 11.3.0.');
    const dependencies = run(install);
    if (dependencies.exitCode === 0) {
      for (const file of repo.files.filter(f => !repo.digest[f.path])) copy(file);
    }
    return fn(run, dependencies);
  } finally {
    ensure(dirname(dir) === parent && inspect(dir)?.isDirectory(), 'Підміна тимчасової теки.');
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

export function windowsEnvironment(dir, bin) {
  const { SystemRoot, ComSpec, PATHEXT } = process.env;
  return { SystemRoot, WINDIR: SystemRoot, ComSpec, PATHEXT, PATH: [bin, dirname(process.execPath),
    join(SystemRoot, 'System32'), SystemRoot].join(';'), USERPROFILE: dir, HOME: dir,
    TEMP: dir, TMP: dir, APPDATA: dir, LOCALAPPDATA: dir, PNPM_HOME: bin, CI: '1', NO_COLOR: '1',
    E2E_PORT: '4399', E2E_SKIP_BUILD: '1', PLAYWRIGHT_BROWSERS_PATH: join(process.env.LOCALAPPDATA, 'ms-playwright'),
    AICHAT_FAKE_AGENTS: '1', AICHAT_DATA_DIR: join(dir, 'data'), AICHAT_HOST: '127.0.0.1',
    AICHAT_CLAUDE_BIN: join(dir, 'no-claude'), AICHAT_CODEX_BIN: join(dir, 'no-codex'), AICHAT_PI_CLI: join(dir, 'no-pi') };
}
export const install = ['install', '--frozen-lockfile', '--prefer-offline', '--ignore-scripts',
  '--store-dir=' + join(root, 'config/local/aichat-store'),
  '--package-import-method=copy'];
