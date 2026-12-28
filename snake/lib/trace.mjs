// Трасування «вимога → код → тести → рев'ю → вердикт → коміт». Читає лише файли з Git і його історію,
// тож працює і в чистому клоні. Доводить узгодженість записів, а не те, що звіт справді отримано цим запуском.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { FILES, digest, filesDigest } from './candidate.mjs';
import { RULES, SCREEN, TASK } from './cases.mjs';

const ALL = [...RULES, SCREEN];
const short = value => String(value).slice(0, 8);

function history(root) {
  const git = (...args) => {
    const child = spawnSync('git', ['-C', root, ...args], { maxBuffer: 32 * 1024 * 1024 });
    return child.status === 0 ? child.stdout : null;
  };
  if (git('rev-parse', '--is-shallow-repository')?.toString().trim() !== 'false') return { failure: 'потрібен Git-репозиторій з повною історією' };
  const trailer = name => `%(trailers:key=${name},valueonly,separator=%x2C)`;
  const log = git('log', `--format=%H%x1f%s%x1f${trailer('Requirement')}%x1f${trailer('Candidate-SHA256')}%x1f${trailer('Run-ID')}%x1e`, '--', 'snake');
  if (!log?.length) return { failure: 'у Git немає комітів у snake/' };
  const commits = log.toString().split('\x1e').map(line => line.trim()).filter(Boolean).map(line => {
    const [hash, subject, requirement, candidate, run] = line.split('\x1f').map(item => item.trim());
    const changed = git('show', '--first-parent', '--name-only', '--format=', hash, '--', 'snake/game')?.toString().trim();
    const files = FILES.map(name => [name, git('cat-file', 'blob', `${hash}:snake/game/${name}`)]);
    return { hash, subject, requirements: requirement.split(',').map(item => item.trim()).filter(Boolean), candidate, run,
      changesGame: Boolean(changed), game: files.every(([, bytes]) => bytes) ? filesDigest(Object.fromEntries(files)) : null };
  });
  return { commits };
}

function evidence(snake) {
  const folder = join(snake, 'evidence');
  return readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile() && entry.name.endsWith('.json'))
    .map(entry => { const path = join(entry.parentPath, entry.name); return { path: relative(snake, path).replaceAll('\\', '/'), ...JSON.parse(readFileSync(path)) }; })
    .filter(item => item.task === TASK && item.id);
}

/** Повертає { failure } або { rows, commits, problems }. Збирає всі розриви, а не лише перший. */
export function trace(root, snake) {
  const { failure, commits } = history(root);
  if (failure) return { failure };
  let files, reports, cases, declared, contract, manifest;
  try {
    files = Object.fromEntries(FILES.map(name => [name, readFileSync(join(snake, 'game', name))]));
    reports = evidence(snake);
    cases = JSON.parse(readFileSync(join(snake, 'public/cases.json')));
    declared = [...readFileSync(join(snake, 'task.md'), 'utf8').matchAll(/^- \*\*(R\d+) /gm)].map(([, id]) => `${TASK}/${id}`);
    contract = Object.fromEntries(['task.md', 'card.md'].map(name => [name, digest(readFileSync(join(snake, name)))]));
    manifest = JSON.parse(readFileSync(join(snake, 'control/manifest.json')));
  } catch (error) { return { failure: `не вдалося прочитати гру, докази або вимогу: ${error.code ?? error.name}` }; }

  const problems = [];
  const sha = filesDigest(files);
  const passed = item => ['CHECKS_PASSED', 'ACCEPTED'].includes(item.status);
  const accepted = reports.find(item => item.status === 'ACCEPTED' && item.candidate_sha256 === sha);
  if (!accepted) problems.push(`SHA гри ${short(sha)} не має звіту ACCEPTED`);
  if (accepted) {
    for (const [name, hash] of Object.entries(contract)) if (accepted.contract?.[name] !== hash) problems.push(`${accepted.path}: рев'ю стосується іншої версії ${name}`);
    for (const [set, name] of [['public', 'public/cases.json'], ['holdout', 'control/private/holdout.json']]) {
      if (accepted.sets?.[set] !== manifest.sha256?.[name]) problems.push(`${accepted.path}: набір ${set} не збігається з manifest.json`);
    }
  }
  const calibration = accepted && reports.find(item => item.id === accepted.calibration?.run_id);
  if (accepted && !(calibration && passed(calibration))) problems.push('немає звіту успішного калібрування рев\'юера');

  for (const commit of commits) {
    const wrong = text => problems.push(`коміт ${short(commit.hash)}: ${text}`);
    if (!commit.requirements.length) wrong('немає рядка Requirement');
    const unknown = commit.requirements.filter(id => !ALL.includes(id));
    if (unknown.length) wrong(`невідомі вимоги ${unknown.join(', ')}`);
    if (!commit.changesGame && !commit.candidate && !commit.run) continue;
    if (!commit.candidate || !commit.run) { wrong('для гри потрібні Candidate-SHA256 і Run-ID'); continue; }
    if (commit.candidate !== commit.game) wrong(`Candidate-SHA256 ${short(commit.candidate)} не збігається з файлами гри ${commit.game ? short(commit.game) : '(їх немає)'}`);
    const run = reports.find(item => item.id === commit.run);
    if (!run) wrong(`немає звіту запуску ${short(commit.run)}`);
    else if (run.candidate_sha256 !== commit.candidate) wrong(`у звіті ${run.path} інший SHA: ${short(run.candidate_sha256)}`);
    else if (!passed(run)) wrong(`звіт ${run.path} має статус ${run.status}`);
  }
  const lastGame = commits.find(commit => commit.changesGame);
  if (!lastGame) problems.push('жоден коміт не додає гру');
  else if (lastGame.game !== sha) problems.push(`файли гри на диску ${short(sha)} відрізняються від останнього коміту гри ${short(lastGame.hash)}`);

  if (declared.join() !== ALL.join()) problems.push(`вимоги в task.md (${declared.length}) не збігаються з перевірками`);
  const rows = ALL.map(id => {
    const code = FILES.flatMap(name => files[name].toString('utf8').split('\n')
      .flatMap((line, index) => new RegExp(`${id}\\b`).test(line) ? [`${name}:${index + 1}`] : []));
    if (!code.length) problems.push(`${id}: немає посилання в коді`);
    const counts = accepted?.results?.[id];
    let tests;
    if (id === SCREEN) {
      const page = accepted?.stages?.some(item => item.name === 'page' && item.status === 'passed');
      if (!page) problems.push(`${id}: немає перевірки сторінки`);
      tests = page ? 'формальна перевірка сторінки; гру дивиться людина' : 'немає';
    } else {
      const visible = cases.filter(item => item.requirement === id).length;
      const good = ['public', 'holdout'].every(set => counts?.[set]?.total > 0 && counts[set].passed === counts[set].total);
      if (!visible || !good || counts.public.total !== visible) problems.push(`${id}: немає повного набору пройдених тестів`);
      tests = counts ? ['public', 'holdout'].map(set => `${set} ${counts[set]?.passed ?? 0}/${counts[set]?.total ?? 0}`).join(', ') : 'немає';
    }
    const about = (report, field) => report?.review?.[field]?.filter(item => item.requirement === id) ?? [];
    const review = accepted ? [`знахідок ${about(accepted, 'findings').length}`, `зауважень ${about(accepted, 'notes').length}`] : ['немає'];
    const control = about(calibration, 'findings').filter(item => item.verdict === 'confirmed').length;
    if (control) review.push(`на контрольному дефекті підтверджено ${control}`);
    const linked = commits.filter(commit => commit.changesGame && commit.requirements.includes(id)).map(commit => short(commit.hash));
    if (!linked.length) problems.push(`${id}: жоден коміт гри не посилається на вимогу`);
    return { requirement: id, code, tests, review: review.join(', '), verdict: accepted ? `ACCEPTED ${short(sha)}` : 'немає', commits: linked };
  });
  return { sha, accepted: accepted?.path ?? null, rows, problems,
    commits: commits.map(({ hash, subject, candidate, run }) => ({ commit: short(hash), subject, candidate: candidate && short(candidate), run: run && short(run) })) };
}

export const table = rows => ['| Вимога | Код | Тести | Рев\'ю | Вердикт | Коміт гри |', '| --- | --- | --- | --- | --- | --- |',
  ...rows.map(row => `| ${row.requirement} | ${row.code.join(', ') || 'немає'} | ${row.tests} | ${row.review} | ${row.verdict} | ${row.commits.join(', ') || 'немає'} |`)].join('\n');
