import { mkdirSync, mkdtempSync, readdirSync, rmSync, unlinkSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { command as invoke } from '../runs/budget.mjs';
import { ensure, json, sha256 } from '../verification/gates.mjs';
import { inspect } from '../storage/tasks.mjs';
import { folder, location, read, save, scan, fingerprint, validateRunId } from './files.mjs';
import { binaryPatch, cloneAt, git, head } from './git.mjs';
import { testEnv } from '../security/policy.mjs';

const defaultRoot = resolve(import.meta.dirname, '../..');

export function runTests(source, command) {
  const [program, ...args] = command;
  const result = invoke(program, args, {
    cwd: source, env: testEnv(), encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024,
  });
  if (result.error) throw result.error;
  ensure(result.status !== null, 'Базовий тест перервано.');
  return {
    command, exitCode: result.status, status: result.status === 0 ? 'PASSED' : 'FAILED',
    stdout: result.stdout, stderr: result.stderr,
  };
}

/** Викликає контролер з довіреною командою тестів та явним набором відкритих документів. */
export function prepareWorkspace({
  root = defaultRoot, runId, repository, baseSha, context = {}, testCommand, reserved = false,
}) {
  ensure(Array.isArray(testCommand) && testCommand.length && testCommand.every(s => typeof s === 'string'),
    'Потрібна команда базових тестів.');
  return prepareClone({ root, runId, repository, baseSha, context, reserved }, source => runTests(source, testCommand));
}

// Профіль проєкту може підтвердити вже перевірену базу за відбитком усіх файлів.
export function prepareClone({ root, runId, repository, baseSha, context, reserved = false }, verifyBase) {
  for (const [name, text] of Object.entries(context)) {
    ensure(['requirements.md', 'plan.md', 'instructions.md', 'public.json'].includes(name)
      && typeof text === 'string', 'Недозволений матеріал контексту.');
  }
  root = resolve(root);
  repository = resolve(repository);
  const { work, source, evidence } = location(root, runId, true, reserved);
  const token = randomUUID();
  save(join(work, '.owner'), token);
  const docs = folder(work, 'context', true);
  for (const [name, text] of Object.entries(context)) save(join(docs, name), text);
  folder(work, 'output', true);
  folder(evidence, 'snapshots', true);
  cloneAt(repository, baseSha, source);
  const { candidateHash } = fingerprint(source);
  const tests = verifyBase(source, candidateHash);
  ensure(fingerprint(source).candidateHash === candidateHash && head(source) === baseSha,
    'Базові тести змінили вміст клону.');
  const baselineHash = save(join(evidence, 'baseline.json'), json({
    runId, baseSha, token, createdAt: new Date().toISOString(), candidateHash, tests,
  }));
  return { root, runId, repository, baseSha, baselineHash };
}

function open(ws) {
  const paths = location(ws.root, ws.runId);
  const bytes = read(join(paths.evidence, 'baseline.json'));
  ensure(sha256(bytes) === ws.baselineHash, 'Підмінено базовий звіт.');
  const baseline = JSON.parse(bytes);
  ensure(baseline.runId === ws.runId && baseline.baseSha === ws.baseSha
    && read(join(paths.work, '.owner')).toString() === baseline.token, 'Чужа робоча копія.');
  folder(paths.work, 'source');
  folder(paths.source, '.git');
  return { ...paths, baseline, snapshots: folder(paths.evidence, 'snapshots') };
}

function attemptName(attempt) {
  ensure(Number.isSafeInteger(attempt) && attempt > 0, 'Некоректний номер спроби.');
  return 'attempt-' + String(attempt).padStart(3, '0');
}

export function captureSnapshot(ws, attempt) {
  const { source, snapshots } = open(ws);
  const dir = join(snapshots, attemptName(attempt));
  ensure(!inspect(dir), 'Спробу вже зафіксовано.');
  const { files, candidateHash, stamp } = fingerprint(source);
  const index = join(snapshots, '.index-' + randomUUID());
  let patch;
  try {
    patch = binaryPatch(source, ws.baseSha, index);
  } finally {
    if (inspect(index)?.isFile()) unlinkSync(index);
  }
  const after = fingerprint(source);
  ensure(after.candidateHash === candidateHash && after.stamp === stamp, 'Зміни під час фіксації кандидата.');
  mkdirSync(dir);
  const patchHash = save(join(dir, 'changes.patch'), patch);
  const { runId, baseSha, baselineHash } = ws;
  const metadataHash = save(join(dir, 'metadata.json'), json({
    runId, attempt, baseSha, baselineHash, createdAt: new Date().toISOString(), patchHash, candidateHash, files,
  }));
  // Посилання зберігає контролер незалежно від каталогу знімка.
  return { runId, attempt, baseSha, baselineHash, metadataHash, candidateHash };
}

export function loadSnapshot(root, ref) {
  validateRunId(ref.runId);
  const evidence = folder(folder(root, 'runs'), ref.runId);
  ensure(sha256(read(join(evidence, 'baseline.json'))) === ref.baselineHash, 'Підмінено базовий звіт.');
  const dir = folder(folder(evidence, 'snapshots'), attemptName(ref.attempt));
  const bytes = read(join(dir, 'metadata.json'));
  ensure(sha256(bytes) === ref.metadataHash, 'Підміна метаданих знімка.');
  const data = JSON.parse(bytes);
  const patch = read(join(dir, 'changes.patch'));
  ensure(['runId', 'attempt', 'baseSha', 'baselineHash', 'candidateHash'].every(k => data[k] === ref[k])
    && sha256(json(data.files)) === ref.candidateHash && sha256(patch) === data.patchHash,
    'Знімок не відповідає зафіксованій спробі.');
  return { dir, patch };
}

export function applySnapshot(source, patch, ref) {
  ensure(head(source) === ref.baseSha, 'Інший SHA бази.');
  if (patch.length) git(source, ['apply', '--binary', '--index', '--whitespace=nowarn', '-'], { input: patch });
  const actual = fingerprint(source);
  ensure(actual.candidateHash === ref.candidateHash, 'Не збігається відбиток відновленого кандидата.');
  return actual;
}

/** Відтворення у свіжій робочій копії, навіть після очищення вихідного Run. */
export function restoreSnapshot(ws, ref) {
  const { source, baseline } = open(ws);
  ensure(ws.runId !== ref.runId && ws.baseSha === ref.baseSha
    && fingerprint(source).candidateHash === baseline.candidateHash, 'Потрібен новий чистий клон тієї ж бази.');
  const { patch } = loadSnapshot(ws.root, ref);
  return applySnapshot(source, patch, ref).candidateHash;
}

/** Контролер передає перевірці лише свіжий клон, не змінну теку розробника. */
export async function verifySnapshot(ws, ref, check, { replay = false } = {}) {
  if (!replay) return verifyIn(ws, ref, check, open(ws).work, false);
  const parent = folder(ws.root, 'workspaces', true);
  const temp = mkdtempSync(join(parent, 'replay-'));
  try { return await verifyIn(ws, ref, check, temp, true); }
  finally {
    ensure(dirname(temp) === parent && inspect(temp)?.isDirectory(), 'Змінено тимчасову теку повтору.');
    scan(temp);
    rmSync(temp, { recursive: true, maxRetries: 3 });
  }
}

async function verifyIn(ws, ref, check, work, archived) {
  ensure(ws.runId === ref.runId && ws.baselineHash === ref.baselineHash, 'Знімок іншого Run.');
  const { patch, dir } = loadSnapshot(ws.root, ref);
  const target = join(mkdtempSync(join(work, 'verify-')), 'source');
  cloneAt(ws.repository, ws.baseSha, target);
  const before = applySnapshot(target, patch, ref);
  const result = await check(target);
  if (!archived) open(ws);
  loadSnapshot(ws.root, ref);
  folder(dirname(target), 'source');
  const after = fingerprint(target);
  ensure(after.candidateHash === ref.candidateHash && after.stamp === before.stamp
    && head(target) === ws.baseSha, 'Кандидат змінився під час перевірки. Приймання заблоковано.');
  const replay = join(dir, 'replay.json');
  if (!archived && !inspect(replay)) save(replay, json(ref));
  ensure(read(replay).toString() === json(ref), 'Підмінено підтвердження відтворення.');
  return result;
}

/** Викликати після зупинки виконавців. Видаляється тільки перевірена тека цього Run. */
export function cleanupWorkspace(ws, refs) {
  const { work, snapshots, source } = open(ws);
  ensure(Array.isArray(refs) && refs.length && refs.length === readdirSync(snapshots).length
    && new Set(refs.map(r => r.attempt)).size === refs.length, 'Неповний набір доказів.');
  for (const ref of refs) {
    ensure(ref.runId === ws.runId && ref.baselineHash === ws.baselineHash, 'Докази іншого Run.');
    const { dir } = loadSnapshot(ws.root, ref);
    ensure(read(join(dir, 'replay.json')).toString() === json(ref), 'Відтворення не підтверджено.');
  }
  const latest = refs.reduce((a, b) => a.attempt > b.attempt ? a : b);
  scan(work);
  ensure(fingerprint(source).candidateHash === latest.candidateHash, 'Є незбережені зміни робочої копії.');
  ensure(dirname(work) === resolve(ws.root, 'workspaces') && work === join(dirname(work), ws.runId),
    'Очищення за межами Run заборонено.');
  rmSync(work, { recursive: true, maxRetries: 3 });
}
