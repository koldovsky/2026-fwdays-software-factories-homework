import { readFileSync } from 'node:fs';

const tasks = JSON.parse(readFileSync(new URL('./task.json', import.meta.url), 'utf8'));
const runs = JSON.parse(readFileSync(new URL('./run.json', import.meta.url), 'utf8'));
const hasText = value => typeof value === 'string' && value.trim().length > 0;

// Факти надає контролер після перевірок. CLI не приймає їх від користувача.
const taskRules = {
  START_ANALYSIS: [f => hasText(f.request), 'Потрібен початковий запит.'],
  REQUEST_CLARIFICATION: [(f, s) => hasText(f.question) && s.questions.length === 0, 'Потрібне одне нове запитання.'],
  ANSWER: [(f, s) => hasText(f.answer) && s.questions.length === 1, 'Потрібна відповідь на відкрите питання.'],
  SUBMIT_REQUIREMENTS: [f => f.validated, 'Вимоги не пройшли валідацію.'],
  APPROVE_REQUIREMENTS: [(f, s) => f.approved === true && s.questions.length === 0,
    'Потрібне погодження вимог без відкритих питань.'],
  REVISE_REQUIREMENTS: [f => hasText(f.reason), 'Вкажіть причину перегляду вимог.'],
  SUBMIT_PLAN: [(f, s) => f.validated && s.questions.length === 0, 'План не пройшов валідацію.'],
  APPROVE_PLAN: [f => f.approved, 'Потрібне погодження плану.'],
  REVISE_PLAN: [f => hasText(f.reason), 'Вкажіть причину перегляду плану.'],
  SEAL_CHECKS: [(f, s) => f.checksValid === true && f.coverageComplete === true && f.controlSealed === true
    && (s.status !== 'READY' || (f.replaceApproved === true && !!s.control && !s.activeRunId && !s.lastRunId && !s.rework)),
    'Потрібні перевірені правила, повне покриття та зафіксований Control.'],
  START_RUN: [(f, s) => !s.activeRunId && hasText(f.runId) && f.dependenciesReady === true
    && f.resourcesAvailable === true && f.approvalsValid === true, 'Перевірте Run, залежності, ресурси та погодження.'],
  RUN_PASSED: [matchesRun('PASSED'), 'Активний Run не підтвердив успіх.'],
  RUN_FAILED: [matchesRun('FAILED'), 'Немає підтвердженої невдачі активного Run.'],
  RUN_CANCELLED: [matchesRun('CANCELLED'), 'Скасування активного Run не підтверджено.'],
  RETRY: [f => f.retryRequested, 'Повтор має обрати людина.'],
  ACCEPT_RESULT: [f => hasText(f.candidateSha) && f.candidateSha === f.approvedSha && f.approved === true,
    'Потрібне погодження конкретного SHA кандидата.'],
  REPORT_DEFECT: [f => hasText(f.reason), 'Опишіть дефект.'],
  START_INTEGRATION: [f => f.approvalValid === true && f.candidateValid === true && f.baseValid === true,
    'Перевірте погодження, кандидата та базу.'],
  OBSERVE_PR: [f => hasText(f.resultUrl) && ['OPEN', 'CLOSED'].includes(f.status),
    'Потрібен перевірений стан PR.'],
  CONFIRM_MERGE: [f => f.merged === true && hasText(f.resultUrl), 'Потрібне підтвердження злиття та посилання.'],
  REQUEST_CHANGES: [f => hasText(f.reason), 'Опишіть потрібну зміну коду.'],
  CANCEL: [(f, s) => f.cancelRequested === true && !s.activeRunId && s.status !== 'IN_PROGRESS',
    'Потрібен явний запит на скасування та зупинений Run.'],
};

function matchesRun(status) {
  return (f, s) => hasText(f.runId) && s.activeRunId === f.runId && f.runStatus === status;
}

const runRules = {
  PREPARE: [f => f.inputsFrozen, 'Зафіксуйте вхідні дані Run.'],
  START_ATTEMPT: [f => f.workspaceReady === true && f.baselineReady === true && f.g0Passed === true,
    'Потрібні робоча копія, базові результати й успіх G0.'],
  CAPTURE_CANDIDATE: [f => f.developerFinished === true && f.snapshotSaved === true && f.diffSaved === true,
    'Потрібні завершена спроба, знімок та diff.'],
  CHECKS_PASSED: [f => f.g1ThroughG6Passed, 'Не всі обов’язкові G1–G6 пройдено.'],
  REVIEW_PASSED: [f => f.g7Passed === true && f.integrityVerified === true && f.evidenceReady === true,
    'Потрібні успіх G7, цілісність і докази.'],
  DEFECT: [f => f.defectConfirmed, 'Потрібен підтверджений дефект.'],
  RETRY: [f => f.feedbackSafe === true && f.resourcesAvailable === true,
    'Потрібні безпечний відгук та доступні ресурси.'],
  EXHAUST_LIMIT: [f => f.limitReached === true && hasText(f.reason), 'Вкажіть вичерпаний ліміт.'],
  PAUSE: [f => f.pauseRequested === true || f.stop === true, 'Потрібен запит паузи або STOP.'],
  RESUME: [f => f.resumeRequested === true && f.snapshotVerified === true && f.stop === false,
    'Потрібні явне відновлення, перевірений знімок та знятий STOP.'],
  BLOCK: [f => hasText(f.reason), 'Вкажіть причину блокування.'],
  UNBLOCK: [f => f.obstacleRemoved === true && f.stop === false, 'Перешкоду або STOP ще не усунуто.'],
  CANCEL: [f => f.cancelRequested === true && f.processesStopped === true
    && f.evidenceSaved === true && f.resourcesReleased === true,
    'Підтвердьте скасування, зупинку процесів, збереження доказів і звільнення ресурсів.'],
};

function destination(table, rules, state, event, facts) {
  const { status } = state;
  if (!Object.hasOwn(table, status) || !Object.hasOwn(table[status], event) || !Object.hasOwn(rules, event)) {
    throw new Error(`Перехід за подією ${event} зі стану ${status} заборонено.`);
  }
  const [allowed, reason] = rules[event];
  if (allowed(facts, state) !== true) throw new Error(reason);
  return table[status][event];
}

/** Чиста перевірка переходу Task. Повертає новий стан без запису на диск. */
export function transitionTask(state, event, facts = {}) {
  const status = destination(tasks, taskRules, state, event, facts);
  const next = { ...state, status };
  if (event === 'REQUEST_CLARIFICATION') next.questions = [...state.questions, facts.question];
  if (event === 'ANSWER') next.questions = state.questions.slice(1);
  if (event === 'REVISE_REQUIREMENTS') next.questions = [];
  if (event === 'START_RUN') next.activeRunId = facts.runId;
  if (state.status === 'IN_PROGRESS') next.activeRunId = null;
  if (event === 'CANCEL' && state.g8) {
    delete next.resultApproval;
    delete next.g8;
  }
  if (event === 'RUN_PASSED') delete next.rework;
  return next;
}

/** Відновлення Run дозволено тільки до збереженого етапу. */
export function transitionRun(state, event, facts = {}) {
  if (event === 'TECHNICAL_RETRY' || event === 'REVIEW_RETRY') {
    if (!Object.hasOwn(runs[state.status] ?? {}, 'PAUSE') || !facts.safe
        || (event === 'REVIEW_RETRY' && state.status !== 'REVIEWING')) {
      throw new Error('Повтор цієї операції заборонено.');
    }
    return { ...state };
  }
  const status = destination(runs, runRules, state, event, facts);
  const { interrupted, interruptionReason, ...rest } = state;
  if (status === '$interrupted') {
    if (!Object.hasOwn(runs, interrupted) || !Object.hasOwn(runs[interrupted], 'PAUSE')) {
      throw new Error('Не вдалося визначити перерваний етап Run.');
    }
    return { ...rest, status: interrupted };
  }
  const next = { ...rest, status };
  if (event === 'BLOCK' || event === 'PAUSE') {
    next.interrupted = state.status;
    next.interruptionReason = facts.reason ?? (facts.stop ? 'STOP' : 'Пауза за запитом');
  }
  if (event === 'EXHAUST_LIMIT') next.reason = facts.reason;
  return next;
}
