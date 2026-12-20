import { isUtf8 } from 'node:buffer';
import { readFileSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { changeTask, createTask, getTask, listTasks } from '../tasks/manager.mjs';
import { validateDraft } from '../tasks/documents.mjs';
import { resumeTask } from '../tasks/resume.mjs';
import { checksCli } from './checks.mjs';
import { workspaceDemo } from '../workspace/demo.mjs';
import { runsCli } from './runs.mjs';
import { dashboardCli } from './dashboard.mjs';
import { securityCli } from './security.mjs';
import { agentsCli } from './agents.mjs';
import { control } from '../runs/runtime.mjs';

const usage = `Команди фабрики
  node factory.mjs project inspect
  node factory.mjs project baseline [--build]
  node factory.mjs project isolation --live  (синтетична проба, витрачає квоту CLI)
  node factory.mjs project status
  node factory.mjs project plan TASK-NNN --revision N
  node factory.mjs project prepare TASK-NNN --revision N
  node factory.mjs task create --title "Назва" (--request "Текст" | --file "запит.md") [--type feature] [--author "Ім’я"] [--synthetic]
  node factory.mjs task list
  node factory.mjs task resume TASK-001
  node factory.mjs task show TASK-001
  node factory.mjs task continue TASK-001 [--revision 1]
  node factory.mjs task cancel TASK-001 [--revision 2]
  node factory.mjs task ask TASK-001 --question "Де шукати?"
  node factory.mjs task answer TASK-001 --answer "У чаті" [--reason "..."] [--alternatives "..."] [--links FR-001]
  node factory.mjs task validate TASK-001 [requirements|plan] [--file документ.md | --example search]
  node factory.mjs task submit TASK-001 requirements|plan [--file документ.md | --example search]
  node factory.mjs task revise TASK-001 requirements|plan --reason "Зауваження"
  node factory.mjs approve requirements|plan TASK-001 --version 1
  node factory.mjs checks prepare TASK-001 --example search
  node factory.mjs checks prepare TASK-NNN --hybrid --revision N
  node factory.mjs approve checks TASK-001 --version N --sha256 HASH
  node factory.mjs checks verify TASK-001
  node factory.mjs checks demo TASK-001
  node factory.mjs checks lab --local | --faults | --live
  node factory.mjs task proof TASK-NNN
  node factory.mjs approve result TASK-NNN --revision N --sha256 HASH --evidence HASH
  node factory.mjs task defect TASK-NNN --revision N --reason "Опис дефекту"  (AiChat повертається в READY)
  node factory.mjs integration publish TASK-001  (локальний Git та імітація GitHub)
  node factory.mjs integration publish TASK-002 --dry-run  (AiChat · лише перевірка та локальна чернетка)
  node factory.mjs integration publish TASK-002  (AiChat · push і відкриття PR або звірка наявного PR)
  node factory.mjs integration sync TASK-001
  node factory.mjs integration sync TASK-002  (AiChat · звірка PR та історії main без запису в GitHub)
  node factory.mjs integration archive TASK-002  (фінальний звіт та перевірка відновлення)
  node factory.mjs integration cleanup TASK-002  (після перевірки архіву · очищення робочої теки Run)
  node factory.mjs workspace demo
  node factory.mjs run preflight TASK-NNN --revision N  (AiChat, без створення Run і викликів агентів)
  node factory.mjs run start TASK-001 [--foreground] [--clean | --from RUN-001 --attempt 1]
  node factory.mjs run start TASK-002 --foreground  (AiChat, лише READY після репетиції Control v2)
  node factory.mjs run pause RUN-001
  node factory.mjs run resume RUN-001 [--foreground]
  node factory.mjs run cancel RUN-001
  node factory.mjs stop
  node factory.mjs run status RUN-001
  node factory.mjs run replay RUN-001 --attempt 2
  node factory.mjs run replay RUN-002 --attempt 1  (AiChat, повтор G4 для збережених патчів без агентів)
  node factory.mjs status
  node factory.mjs dashboard start|status|stop|export
  node factory.mjs security show analyst|architect|qa-before|developer|qa-after|reviewer
  node factory.mjs security test|status
  node factory.mjs doctor
  node factory.mjs agent show <роль> [--provider codex|claude]
  node factory.mjs agent analyze|plan TASK-001 --revision N [--provider codex|claude]
  node factory.mjs agent demo [--provider codex|claude]
  node factory.mjs agent verify
  node factory.mjs history TASK-001`;

/** @param {string} path Шлях відносно поточного каталогу користувача або абсолютний. */
function readMarkdown(path) {
  if (!/\.(md|markdown)$/i.test(path)) throw new Error('Вкажіть Markdown-файл (.md або .markdown).');
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Файл ${path} не знайдено.`);
  }
  const content = readFileSync(path);
  if (!isUtf8(content)) throw new Error('Збережіть Markdown-файл у кодуванні UTF-8.');
  return content.toString('utf8');
}

/** @param {string[]} args */
function create(args) {
  const { values, tokens } = parseArgs({
    args, tokens: true,
    options: {
      title: { type: 'string' }, request: { type: 'string' }, file: { type: 'string' },
      type: { type: 'string' }, author: { type: 'string' },
      synthetic: { type: 'boolean' },
    },
  });
  if (tokens.length !== Object.keys(values).length) {
    throw new Error('Вкажіть кожен параметр лише один раз.');
  }
  if ((values.request === undefined) === (values.file === undefined)) {
    throw new Error('Вкажіть одне джерело запиту — --request або --file.');
  }
  const request = values.request ?? readMarkdown(values.file);
  const id = createTask({ title: values.title, request, type: values.type, author: values.author, synthetic: values.synthetic });
  return `Створено ${id} (DRAFT) у tasks/${id}/\nПерегляд — node factory.mjs task show ${id}`;
}

const reviewFlags = {
  ask: ['question'], answer: ['answer', 'reason', 'alternatives', 'links'],
  validate: ['file', 'example'], submit: ['file', 'example'],
  revise: ['reason'], approve: ['version'],
};

function positiveInteger(text, flag) {
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(Number(text))) {
    throw new Error(`Вкажіть --${flag} з додатним цілим числом.`);
  }
  return Number(text);
}

function review(command, id, kind, args) {
  const flags = [...reviewFlags[command]];
  if (command !== 'validate') flags.push('revision');
  const { values, tokens } = parseArgs({
    args, tokens: true, options: Object.fromEntries(flags.map(key => [key, { type: 'string' }])),
  });
  if (tokens.length !== Object.keys(values).length) throw new Error('Повтор параметра команди.');
  const options = { ...values, kind };
  if (values.file !== undefined) options.content = readMarkdown(values.file);
  if (command === 'validate') {
    const { state, notice } = getTask(id);
    if (notice) throw new Error(notice);
    const target = kind ?? (['PLANNING', 'PLAN_REVIEW', 'PREPARING_CHECKS', 'READY'].includes(state.status)
      ? 'plan' : 'requirements');
    validateDraft(id, state, target, options);
    return `${id}  ${target}.md · перевірку структури пройдено`;
  }
  if (command === 'approve') options.version = positiveInteger(values.version?.replace(/^v/, ''), 'version');
  const revision = values.revision === undefined ? undefined : positiveInteger(values.revision, 'revision');
  const event = changeTask(id, command, revision, options);
  const version = event.details.version ? ` · ${kind} v${event.details.version}` : '';
  const artifact = event.artifacts.slice(1).map(name => `\ntasks/${id}/${name}`).join('');
  return `${id}  ${event.from} → ${event.to} · ревізія ${event.revision}\n${event.reason}${version}${artifact}`;
}

/** @param {string[]} args Аргументи після factory.mjs. */
export function runCli(args) {
  const [group, action, id] = args;
  if (group === 'project') return import('./project.mjs').then(module => module.projectCli(args.slice(1)));
  if (id && (group === 'integration' || (group === 'approve' && action === 'result')
      || (group === 'task' && ['proof', 'defect'].includes(action)))) {
    return import('./integration.mjs').then(module => module.integrationCli(args));
  }
  if (group === 'checks' && action === 'lab' && args.length === 3) {
    return import('../verification/web/lab.mjs').then(module => module.lab(id));
  }
  if (group === 'doctor' || group === 'agent') return agentsCli(args);
  if (group === 'dashboard') return dashboardCli(args.slice(1));
  if (group === 'security') return securityCli(args.slice(1));
  if (!args.length || (args.length === 1 && group === '--help')) return usage;
  if (group === 'workspace' && action === 'demo' && args.length === 2) return workspaceDemo();
  if (group === 'run' || group === 'status' || group === 'stop') return runsCli(args);
  if ((group === 'checks' && action !== 'approve') || (group === 'approve' && action === 'checks')) {
    return checksCli(group === 'approve' ? 'approve' : action, id, args.slice(3));
  }
  if (group === 'approve' && id) return review('approve', id, action, args.slice(3));
  if (group === 'history' && args.length === 2) {
    const { history } = getTask(action);
    return history.map(e =>
      `#${e.sequence} ${e.timestamp} ${e.taskId} ${e.type} ${e.from ?? '∅'} → ${e.to} (${e.actor}) · ${e.reason}`
      + (e.details?.version ? ` v${e.details.version}` : '')
    ).join('\n');
  }
  if (group === 'task') {
    if (action === 'resume' && args.length === 3) return JSON.stringify(resumeTask(id), null, 2);
    if (action === 'create') return create(args.slice(2));
    if (id && action !== 'approve' && Object.hasOwn(reviewFlags, action)) {
      const hasKind = ['submit', 'revise', 'validate'].includes(action) && args[3] && !args[3].startsWith('--');
      return review(action, id, hasKind ? args[3] : undefined, args.slice(hasKind ? 4 : 3));
    }
    if (id && (action === 'continue' || action === 'cancel')) {
      const [, , , flag, value] = args;
      if (args.length !== 3 && (args.length !== 5 || flag !== '--revision'
          || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))) {
        throw new Error('Після ID дозволено лише --revision з додатним цілим числом.');
      }
      if (action === 'cancel') {
        const { state, notice } = getTask(id);
        if (notice) throw new Error(`${notice} Команду не застосовано. Перевірте task show.`);
        if (state.activeRunId && (value === undefined || Number(value) === state.revision)) {
          return control(state.activeRunId, 'cancel').then(() => {
            const next = getTask(id).state;
            if (next.lastRunId !== state.activeRunId || next.status !== 'NEEDS_ATTENTION') {
              throw new Error('Стан завдання змінився під час скасування.');
            }
            const event = changeTask(id, action, next.revision);
            return `${id}  ${event.from} → ${event.to} · ревізія ${event.revision}`;
          });
        }
      }
      const event = changeTask(id, action, value === undefined ? undefined : Number(value));
      return `${id}  ${event.from} → ${event.to} · ревізія ${event.revision}\n${event.reason}`;
    }
    if (action === 'list' && args.length === 2) {
      const rows = listTasks().map(t => `${t.id}  ${t.status}  ${t.title}`);
      return rows.join('\n') || 'Завдань поки немає.';
    }
    if (action === 'show' && args.length === 3) {
      const { task, state, request, notice } = getTask(id);
      return [
        ...(notice ? [notice] : []),
        `${id}  ${state.status}  ${task.title} · ревізія ${state.revision}`,
        `Тип — ${task.type} · Автор — ${task.author} · Створено ${task.createdAt}`,
        '', 'Початковий запит', request, '',
        ...state.questions.map(question => `Відкрите питання — ${question}`),
        ...(state.control ? [`Control v${state.control.version} · ${state.control.sha256}`] : []),
        ...(state.activeRunId ? ['Активний Run · ' + state.activeRunId] : []),
        ...(state.lastRunId ? ['Останній Run · ' + state.lastRunId] : []),
        ...(state.g8 ? ['G8 ' + state.g8 + ' · SHA-256 ' + state.candidateHash] : []),
        ...(state.resultApproval ? ['Рішення G8 · tasks/' + id + '/' + state.resultApproval.file] : []),
        ...(state.integration ? [(state.integration.repository ? 'GitHub · ' : 'Локальна інтеграція · ') + (state.integration.resultUrl ?? state.integration.branch)
          + ' · ' + (state.integration.status ?? 'PENDING')] : []),
        ...(state.integration?.repository ? [state.integration.branch + ' · ' + state.integration.head] : []),
        ...(state.integration?.mergeKind ? [state.integration.mergeKind + ' · ' + state.integration.mergeSha] : []),
        ...(state.status === 'ACCEPTANCE_REVIEW' ? ['Рішення G8 · node factory.mjs task proof ' + id] : []),
        ...Object.entries(state.documentVersions).map(([kind, version]) => {
          const mark = state.approvals?.[kind] ? ' · погоджено' : '';
          return `Остання версія — ${kind} v${version}${mark}`;
        }),
        `Доступні дії — ${resumeTask(id).nextActions.join(', ')}`,
        `Історія — node factory.mjs history ${id}`,
      ].join('\n');
    }
  }
  throw new Error(`Невідома команда або неправильна кількість аргументів.\n${usage}`);
}
