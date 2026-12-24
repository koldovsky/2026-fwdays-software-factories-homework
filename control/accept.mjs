// Human acceptance: ties a person's decision to one version of the code, the requirement and the examples.
// It writes a record to accepted/ and does not commit or push anything.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { cases, evaluate } from './evaluate.mjs';
import { TARGET, TASK, reports, reviews, same, short, versions } from './store.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const score = report => report.gates.map(gate => `${gate.name} ${gate.passed ?? '?'}/${gate.total}`).join(' · ');

// Returns { refusal } or everything the person needs to decide.
export function prepare() {
  const now = versions();
  const record = `accepted/${short(now.sha256)}-${short(now.contract)}-${short(now.oracle)}.json`;
  if (existsSync(record)) return { refusal: `цю версію вже прийнято: ${record}` };

  const ofCode = reports('check').filter(report => report.sha256 === now.sha256);
  if (!ofCode.length) return { refusal: `для коду ${short(now.sha256)} немає звіту перевірки. Запустіть /factory` };
  const report = ofCode.find(item => same(item, now));
  if (!report) return { refusal: 'вимогу або приклади змінили після перевірки цього коду. Потрібна нова перевірка' };
  if (report.verdict !== 'ACCEPTED') return { refusal: `вердикт перевірки ${report.verdict}, ${score(report)}` };

  const review = reviews().find(item => same(item, now));
  if (!review) return { refusal: 'для цієї версії немає висновку reviewer. Запустіть /factory' };

  // The saved report is not enough: the check itself may have changed since then.
  const repeated = evaluate(resolve(TARGET), cases);
  if (repeated.verdict !== 'ACCEPTED') return { refusal: `повторна перевірка дала ${repeated.verdict}, ${score(repeated)}` };
  return { now, record, report, review };
}

export async function accept() {
  const ready = prepare();
  if (ready.refusal) {
    console.error(`ВІДМОВЛЕНО: ${ready.refusal}.`);
    return false;
  }
  if (!process.stdin.isTTY) {
    console.error('ВІДМОВЛЕНО: приймає тільки людина у своєму терміналі.');
    return false;
  }
  const { now, report, review, record } = ready;
  console.log(git('diff', '--color', 'HEAD', '--', TARGET));
  console.log(`\nВисновок reviewer:\n${review.text}\n`);
  console.log(`Код ${short(now.sha256)} · вимога ${short(now.contract)} · приклади ${short(now.oracle)}`);
  console.log(`Перевірка: ${report.verdict}, ${score(report)}`);
  console.log(`Reviewer: ${review.verdict === 'defect found' ? 'ЗНАЙШОВ ДЕФЕКТ, прочитайте висновок вище' : 'дефектів не знайшов'}\n`);

  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question('Прийняти цю версію? Введіть «так» або «да»: ');
  prompt.close();
  if (!['так', 'да', 'yes'].includes(answer.trim().toLowerCase())) {
    console.log('Не прийнято. Нічого не змінено.');
    return false;
  }
  if (!same(versions(), now)) {
    console.error('НЕ ПРИЙНЯТО: файли змінилися, поки ви приймали рішення.');
    return false;
  }
  mkdirSync('accepted', { recursive: true });
  writeFileSync(record, JSON.stringify({
    task: TASK, ...now, accepted: new Date().toISOString(), by: git('config', 'user.name'), verdict: report.verdict, gates: report.gates, report: report.id,
    review: { finished: review.finished, verdict: review.verdict, text: review.text }
  }, null, 2) + '\n');
  console.log(`Прийнято: ${record}. Коміт не створено.`);
  return true;
}
