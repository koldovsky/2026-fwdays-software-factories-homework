// Запуск кандидата в окремому процесі Node з permission model.
// Кандидат може читати лише свою теку (і сам харнес). Файлова система поза нею, child_process і worker заборонені.
// Межі: це не ОС-пісочниця. Мережу permission model не обмежує, а код кандидата в тому самому процесі, що й харнес,
// міг би підміняти прототипи. Тому результат приймаємо лише з рівно одним рядком з одноразовим nonce і кодом 0.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve, sep } from 'node:path';

const controlDir = import.meta.dirname;
const harness = resolve(controlDir, 'harness.mjs');

export function runSandboxed(dir, scenarios, timeout = 2500) {
  // Запобіжник: --allow-fs-read=<dir> дає читання всієї теки з підтеками. Якщо dir є control/ або його предком
  // (наприклад, корінь репозиторію), кандидат побачить holdout. Така конфігурація заборонена.
  dir = resolve(dir);
  if (dir === controlDir || controlDir.startsWith(dir + sep)) {
    return { ok: false, error: 'тека кандидата містить control/: читання holdout не обмежене, запуск заборонено', stderr: '' };
  }
  const nonce = randomBytes(16).toString('hex');
  const run = spawnSync(
    process.execPath,
    ['--permission', `--allow-fs-read=${dir}`, `--allow-fs-read=${harness}`, harness, dir],
    { input: JSON.stringify({ nonce, scenarios }), encoding: 'utf8', timeout, env: {}, cwd: dir, maxBuffer: 8_000_000 },
  );
  const stderr = (run.stderr ?? '').trim();
  const lines = (run.stdout ?? '').split('\n').filter(line => line.startsWith(nonce));
  if (run.error?.code === 'ETIMEDOUT') return { ok: false, error: 'тайм-аут кандидата', stderr };
  if (run.status !== 0) return { ok: false, error: `кандидат завершився з кодом ${run.status}`, stderr };
  if (lines.length !== 1) return { ok: false, error: `очікувано один результат від харнеса, отримано ${lines.length}`, stderr };
  try {
    return { ok: true, results: JSON.parse(lines[0].slice(nonce.length)), stderr };
  } catch {
    return { ok: false, error: 'результат харнеса не JSON', stderr };
  }
}
