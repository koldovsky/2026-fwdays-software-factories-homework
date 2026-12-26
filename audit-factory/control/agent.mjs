// Агент фабрики: claude -p без інструментів в одноразовому контейнері.
// Файлів хоста контейнер не бачить, а в мережу виходить лише через proxy.mjs до Claude API.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MODEL = 'claude-sonnet-5-6';
const IMAGE = 'audit-agent';
const CALL_LIMIT_MS = 180_000;
const CALL_BUDGET_USD = '0.50';
const PROXY = 'http://audit-proxy:3128';
const LIMITS = ['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
  '--pids-limit', '256', '--memory', '1g', '--cpus', '1'];

const PLAN_PROMPT = `Ти допомагаєш фабриці, яка змінює тексти записів аудиту. Product owner описує задачу простими словами.
Визнач, які записи треба змінити, щоб виконати саме цю задачу. Нових текстів не пиши.
Відповідай лише JSON без пояснень: {"keys": ["..."], "related": ["..."], "question": ""}
- keys: ключі записів, яких стосується задача;
- related: інші записи з тією самою проблемою, про які задача не просить;
- question: якщо задача незрозуміла або жоден запис не підходить, коротке запитання до product owner, а keys порожній.`;

const WRITE_PROMPT = `Ти пишеш нові тексти записів аудиту за задачею product owner.
Product owner підтвердив, що задача стосується кожного запису зі списку: зміни кожен і нічого понад задачу.
Дотримуйся правил тексту.
Відповідай лише JSON без пояснень: {"texts": {"ключ": "новий текст"}}`;

// Причина, через яку ран не стартує: це не відмова за правилом і не результат агента.
export class Blocked extends Error {}

const source = (name) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), name), 'utf8');
const dockerfileSha = () => createHash('sha256').update(source('Dockerfile')).digest('hex');
// Перший рядок помилки без токенів: причина потрапляє в публічний store.
const brief = (text) => String(text).trim().split('\n')[0].slice(0, 200).replace(/sk-ant-[\w-]+/g, 'sk-ant-***');
const NO_DOCKER = 'не знайдено Docker. Встановіть Docker Desktop';
const BAD_ANSWER = 'агент відповів не в тому форматі. Спробуйте ще раз';
const BUILD = 'Команда:\nnode audit-factory/control/factory.mjs build';

// Причини, які людина може виправити сама, – простими словами.
function agentError(text) {
  const line = brief(text);
  if (/\b401\b|authenticat/i.test(line)) return 'Claude не прийняв токен. Створіть новий командою claude setup-token';
  // Оригінал лишається в дужках: у ньому буває час, коли ліміт відновиться.
  if (/\b429\b|rate limit|usage limit|hit your [\w ]*limit/i.test(line)) {
    return `вичерпано ліміт Claude. Спробуйте пізніше (${line})`;
  }
  if (/budget/i.test(line)) return `виклик агента дійшов до ліміту витрат $${CALL_BUDGET_USD}`;
  return `агент не відповів: ${line}`;
}

function docker(args, options) {
  const done = spawnSync('docker', args, { encoding: 'utf8', timeout: 60_000, ...options });
  if (done.error?.code === 'ENOENT') throw new Blocked(NO_DOCKER);
  return done;
}

function must(args, what) {
  const done = docker(args);
  if (done.status !== 0) throw new Blocked(`Docker не зміг підготувати ізоляцію агента (${what}): ${brief(done.stderr)}`);
}

// Контекст порожній: Dockerfile подається через stdin, жоден файл проєкту в образ не потрапляє.
export function build() {
  const done = spawnSync('docker', ['build', '--label', `dockerfile=${dockerfileSha()}`, '-t', IMAGE, '-'],
    { input: source('Dockerfile'), stdio: ['pipe', 'inherit', 'inherit'] });
  if (done.status !== 0) {
    console.error(done.error?.code === 'ENOENT' ? NO_DOCKER
      : 'Образ не зібрано. Перевірте, чи запущений Docker Desktop, і повторіть.');
  }
  return done.status === 0;
}

// Модель може обгорнути JSON у ``` чи пояснення: береться від першої { до останньої }.
function parseJson(text) {
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    throw new Error(BAD_ANSWER);
  }
}

// Мережа без виходу назовні, проксі в ній і виклики в контейнерах: проби, план, тексти.
export function openSandbox() {
  // Без цієї перевірки вимкнений Docker виглядав би як «образ не зібрано».
  if (docker(['version', '--format', '{{.Server.Version}}']).status !== 0) {
    throw new Blocked('Docker не запущений. Відкрийте Docker Desktop і повторіть');
  }
  const image = docker(['image', 'inspect', '--format', '{{index .Config.Labels "dockerfile"}}', IMAGE]);
  if (image.status !== 0) throw new Blocked(`образ агента ще не зібрано. ${BUILD}`);
  if (image.stdout.trim() !== dockerfileSha()) throw new Blocked(`образ агента застарів. ${BUILD}`);
  if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) {
    throw new Blocked('немає токена Claude. Отримайте його командою claude setup-token, потім виконайте:\n'
      + 'read -rs CLAUDE_CODE_OAUTH_TOKEN && export CLAUDE_CODE_OAUTH_TOKEN');
  }

  const id = randomBytes(3).toString('hex');
  const network = `audit-net-${id}`;
  const proxy = `audit-proxy-${id}`;
  const close = () => {
    docker(['rm', '-f', proxy]);
    docker(['network', 'rm', network]);
  };

  // Той самий набір прапорців для проб і для агента, тому проби доводять саме його обмеження.
  const inside = (env, command, { input, timeout }) => {
    const name = `audit-agent-${randomBytes(3).toString('hex')}`;
    const done = docker(['run', '--rm', '-i', '--name', name, '--network', network, ...LIMITS,
      ...env.flatMap((item) => ['-e', item]), IMAGE, ...command], { input, timeout });
    if (done.error) docker(['rm', '-f', name]); // ліміт часу вбиває клієнта, а не контейнер
    return done;
  };

  // paths – файли хоста, яких з контейнера не має бути видно: {назва: шлях}.
  const probe = (paths) => {
    const done = inside([`HTTPS_PROXY=${PROXY}`, `PROBE_PATHS=${JSON.stringify(paths)}`],
      ['node', '--input-type=module', '-e', source('probe.mjs')], { timeout: 90_000 });
    if (done.status !== 0) throw new Blocked(`не вдалося перевірити ізоляцію агента: ${brief(done.stderr)}`);
    const report = JSON.parse(done.stdout);
    const ok = report.api === true && report.otherHost === false && report.direct === false
      && Object.values(report.files).every((seen) => seen === false);
    return { ok, report };
  };

  // Один виклик моделі. Токен передається лише назвою змінної, тож у команду не потрапляє.
  const ask = (system, parts) => {
    const input = Object.entries(parts).map(([title, body]) => `## ${title}\n${body}`).join('\n\n');
    const done = inside(
      ['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1', `HTTPS_PROXY=${PROXY}`],
      ['claude', '-p', '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--model', MODEL,
        '--max-budget-usd', CALL_BUDGET_USD, '--output-format', 'json', '--system-prompt', system],
      { input, timeout: CALL_LIMIT_MS });
    if (done.error?.code === 'ETIMEDOUT') {
      throw new Error(`агент не відповів за ${CALL_LIMIT_MS / 60_000} хв. Спробуйте ще раз`);
    }
    let reply;
    try {
      reply = JSON.parse(done.stdout);
    } catch {
      throw new Error(agentError(done.stderr));
    }
    // Помилку входу чи ліміту claude теж віддає з subtype "success", тому дивимось is_error.
    if (done.status !== 0 || reply.is_error || typeof reply.result !== 'string') {
      throw new Error(agentError(reply.result || reply.subtype || done.stderr));
    }
    return { answer: parseJson(reply.result), costUsd: reply.total_cost_usd };
  };

  // Які записи міняти. Відповідь агента – лише пропозиція: вирішує product owner.
  const plan = (task, rules, records) => {
    const { answer, costUsd } = ask(PLAN_PROMPT, {
      Задача: task, 'Правила тексту': rules, Записи: JSON.stringify(records),
    });
    const { keys = [], related = [], question = '' } = answer;
    const known = new Set(records.map(({ key }) => key));
    const isKeys = (list) => Array.isArray(list) && list.every((key) => known.has(key));
    if (!isKeys(keys) || !isKeys(related) || typeof question !== 'string') {
      throw new Error(BAD_ANSWER);
    }
    const unique = [...new Set(keys)];
    const others = [...new Set(related)].filter((key) => !unique.includes(key));
    return { keys: unique, related: others, question: question.trim(), costUsd };
  };

  // Агент бачить лише підтверджені записи. Що він повернув, перевіряє check.mjs.
  const write = (task, rules, records) => {
    const { answer, costUsd } = ask(WRITE_PROMPT, {
      Задача: task, 'Правила тексту': rules, Записи: JSON.stringify(records),
    });
    return { texts: answer.texts ?? null, costUsd };
  };

  try {
    must(['network', 'create', '--internal', network], 'мережа агента');
    must(['run', '-d', '--name', proxy, ...LIMITS, IMAGE, 'node', '--input-type=module', '-e', source('proxy.mjs')], 'проксі');
    must(['network', 'connect', '--alias', 'audit-proxy', network, proxy], 'проксі в мережі агента');
  } catch (error) {
    close();
    throw error;
  }
  return { probe, plan, write, close };
}
