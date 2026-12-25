// Керований запуск: допуск вимоги → доказ ізоляції → спроби агента → рішення контролера.
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { requirementApproved } from './approvals.mjs';
import { evaluate } from './evaluate.mjs';
import { inputList, inputs, launch, probe, workspace } from './agent.mjs';
import { readTree } from './hash.mjs';

export function feedback(ctx, report) {
  const last = report.checks.at(-1);
  if (last.type === 'cases' && ctx.contract.checks[last.name]?.secret) return `Публічні приклади пройшли. Приховані: ${last.passed} з ${last.total}. Перечитай вимогу й перевір кожне правило.`;
  if (last.type === 'cases') return `Публічні приклади: ${last.passed} з ${last.total}. ${last.reason ?? ''}\n${JSON.stringify(last.failed ?? [], null, 2)}`;
  if (last.type === 'review') return 'Незалежне рев\'ю знайшло порушення вимоги. Перечитай вимогу й перевір кожне правило.';
  return `Перевірка «${last.name}» не пройшла. ${last.reason ?? ''}`;
}

export async function build(ctx, say = () => {}) {
  const { limits, models } = ctx.contract;
  const id = `build-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const deadline = Date.now() + limits.minutes * 60000;
  const summary = { id, started: new Date().toISOString(), order: ctx.order.change, ...ctx.hashes, models, probe: null, attempts: [], usd: 0, status: null, reason: null };
  const spend = usd => { summary.usd = usd === null || summary.usd === null ? null : Number((summary.usd + usd).toFixed(6)); };
  const finish = (status, reason = null) => {
    Object.assign(summary, { status, reason, finished: new Date().toISOString() });
    mkdirSync(join(ctx.runs, id), { recursive: true });
    writeFileSync(join(ctx.runs, id, 'build.json'), JSON.stringify(summary, null, 2) + '\n');
    say(`${status}${reason ? `: ${reason}` : ''}`);
    return summary;
  };
  const blocked = () => {
    if (ctx.stopped()) return ['STOPPED', 'Зупинено людиною'];
    if (summary.usd === null) return ['NEEDS_HUMAN', 'Вартість невідома, бюджет не можна контролювати'];
    if (summary.usd >= limits.usd) return ['NEEDS_HUMAN', 'вичерпано бюджет'];
    if (Date.now() >= deadline) return ['NEEDS_HUMAN', 'вичерпано час'];
    return null;
  };

  if (ctx.stopped()) return finish('STOPPED', 'Зупинено людиною');
  if (!requirementApproved(ctx)) return finish('NOT_STARTED', 'Людина не погодила цю версію вимоги й контракту');
  const spec = ctx.validateSpec();
  if (spec.status !== 'PASS') return finish('NOT_STARTED', spec.reason);

  say('Контрольна спроба прочитати підставний секрет');
  summary.probe = probe(ctx, { usd: limits.usd, ms: deadline - Date.now(), log: join(ctx.runs, id, 'probe.jsonl') });
  spend(summary.probe.usd);
  say(`Ізоляція: ${summary.probe.status}`);
  if (summary.probe.status !== 'DENIED') return finish('NOT_STARTED', `Ізоляцію не доведено: ${summary.probe.reason}`);

  const cwd = workspace([...ctx.base, ...inputs(ctx)]);
  try {
    let note = '';
    for (let attempt = 1; attempt <= limits.attempts; attempt++) {
      const stop = blocked();
      if (stop) return finish(...stop);
      say(`Спроба ${attempt} з ${limits.attempts}`);
      const run = launch(ctx, {
        cwd, tools: 'Read,Edit,Write', model: models.agent, usd: limits.usd - summary.usd, ms: deadline - Date.now(), log: join(ctx.runs, id, `attempt-${attempt}.jsonl`),
        prompt: `Прочитай вимогу й публічні приклади у файлах: ${inputList(ctx)}. Реалізуй функцію ${ctx.order.export} у ${ctx.order.entry}. Змінюй лише цей файл, без залежностей, мережі та читання інших файлів. Термінала немає: перевірки запускає фабрика, вона ж ухвалює рішення.${note && `\n\nПопередню спробу відхилено. ${note}`}`
      });
      spend(run.usd);
      const entry = { attempt, usd: run.usd, ms: run.ms, verdict: null, report: null, error: run.error };
      summary.attempts.push(entry);
      if (run.error) return finish('NEEDS_HUMAN', `Агент: ${run.error}`);
      if (ctx.stopped()) return finish('STOPPED', 'Зупинено людиною');

      const candidate = workspace([...readTree(cwd)].filter(([path]) => !path.startsWith('input/')));
      let report;
      try {
        report = await evaluate(ctx, candidate, { attempt, usd: run.usd, source: id, usdLeft: summary.usd === null ? 0 : limits.usd - summary.usd, deadline });
      } finally { rmSync(candidate, { recursive: true, force: true }); }
      for (const check of report.checks) if (check.type === 'review') spend(check.usd ?? null);
      Object.assign(entry, { verdict: report.verdict, report: report.id, candidate: report.candidate });
      say(`Рішення: ${report.verdict}`);
      if (['ACCEPTED', 'WAITING_HUMAN'].includes(report.verdict)) return finish(report.verdict);
      if (ctx.stopped()) return finish('STOPPED', 'Зупинено людиною');
      if (report.verdict === 'NOT_EARNED') return finish('NEEDS_HUMAN', report.reason ?? report.checks.at(-1)?.reason);
      note = feedback(ctx, report);
    }
    return finish(...(blocked() ?? ['NEEDS_HUMAN', 'Спроби вичерпано']));
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}
