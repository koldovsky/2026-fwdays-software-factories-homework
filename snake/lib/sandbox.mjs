// Ізоляція виконавця через bubblewrap. Усередині є лише система, claude, node, вхід у Claude і робоча тека:
// репозиторію, control/, runs/ та домашньої теки там не існує. Мережа лишається, бо без неї немає моделі.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const HOME = '/home/agent';
const WORK = '/work';
// Агент працює до 10 хвилин. Поновити вхід зсередини він не може, тож термін має бути із запасом.
const LOGIN_RESERVE = 20 * 60 * 1000;

const credentials = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), '.credentials.json');

/** Чи вистачить збереженого входу на весь запуск. Перевіряємо до запису старту, щоб не згубити спробу. */
export function loginProblem() {
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN || process.env.ANTHROPIC_API_KEY) return null;
  let expires;
  try { expires = JSON.parse(readFileSync(credentials(), 'utf8')).claudeAiOauth.expiresAt; } catch { return 'не знайдено збереженого входу в Claude'; }
  return expires > Date.now() + LOGIN_RESERVE ? null : 'вхід у Claude скоро спливе: виконайте будь-який запит у claude і повторіть';
}

/** Аргументи bwrap для запуску bin. inputs — файли робочої теки, доступні лише для читання. */
export function sandboxArgs(bin, cwd, inputs) {
  const same = path => existsSync(path) ? ['--ro-bind', realpathSync(path), path] : [];
  const link = path => ['--symlink', `usr${path}`, path];
  const login = existsSync(credentials()) ? ['--ro-bind', realpathSync(credentials()), `${HOME}/.claude/.credentials.json`] : [];
  return ['--unshare-all', '--share-net', '--die-with-parent', '--new-session',
    '--ro-bind', '/usr', '/usr', ...['/bin', '/lib', '/lib64'].flatMap(link), '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
    ...['/etc/ssl', '/etc/pki', '/etc/ca-certificates', '/etc/resolv.conf', '/etc/hosts', '/etc/nsswitch.conf', '/etc/passwd'].flatMap(same),
    '--dir', HOME, ...login,
    '--ro-bind', realpathSync(process.execPath), '/opt/agent/node', '--ro-bind', realpathSync(bin), '/opt/agent/claude',
    '--bind', cwd, WORK, ...inputs.flatMap(name => ['--ro-bind', join(cwd, name), `${WORK}/${name}`]),
    '--chdir', WORK, '--setenv', 'HOME', HOME, '--setenv', 'PATH', '/opt/agent:/usr/bin', '--unsetenv', 'CLAUDE_CONFIG_DIR',
    '/opt/agent/claude'];
}
