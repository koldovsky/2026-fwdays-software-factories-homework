import { spawn } from 'node:child_process';
import { reportAgentEvent } from './agent-progress.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const runsRoot = resolve(root, 'runs/reviewer');
const codexHome = resolve(root, 'runs/maker/codex-home');
const codexCli = process.env.CALC_FACTORY_CODEX_CLI || (process.env.PATH || '').split(delimiter).map(dir => join(dir, 'codex')).find(path => existsSync(path)) || 'codex';
const [command, appliedRunId, mode = 'normal'] = process.argv.slice(2);

function environment() {
  const allowed = ['PATH', 'HOME', 'USER', 'TMPDIR', 'LANG', 'LC_ALL', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS'];
  const env = Object.fromEntries(allowed.filter(key => process.env[key]).map(key => [key, process.env[key]]));
  env.CODEX_HOME = codexHome;
  return env;
}

function findLatestAcceptedReport(candidateSha) {
  const directory = resolve(root, 'runs/check');
  if (!existsSync(directory)) return null;
  const reports = readdirSync(directory).filter(name => name.endsWith('.json')).sort().reverse();
  for (const name of reports) {
    try {
      const report = JSON.parse(readFileSync(join(directory, name), 'utf8'));
      if (report.verdict === 'ACCEPTED' && report.sha256 === candidateSha && report.checkerSha256) return { name, report };
    } catch {}
  }
  return null;
}

function makeWorkspace(runDirectory, baselinePath, candidatePath, reviewInput) {
  const workspace = resolve(tmpdir(), `calc-reviewer-${randomUUID()}`);
  mkdirSync(workspace, { recursive: true, mode: 0o700 });
  for (const relative of ['target/task.md', 'target/projection.test.mjs', 'docs/acceptance-criteria.md']) {
    const destination = join(workspace, relative);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(resolve(root, relative), destination);
  }
  cpSync(baselinePath, join(workspace, 'target/baseline.mjs'));
  cpSync(candidatePath, join(workspace, 'target/candidate.mjs'));
  writeFileSync(join(workspace, 'review-input.json'), JSON.stringify(reviewInput, null, 2) + '\n');
  writeFileSync(join(workspace, 'AGENTS.md'), [
    '# Independent Reviewer workspace',
    '',
    'This is a clean review context. Do not inspect outside this workspace, Maker prompts, Maker plans, private checker data, user settings, or other projects.',
    'Do not edit any file. Review only the provided requirement, acceptance criteria, baseline/candidate files, public tests, and aggregate checker report.',
    'Return exactly one first-line verdict: REVIEW VERDICT: APPROVE or REVIEW VERDICT: REQUEST_CHANGES. Then list concrete findings with file and line, reproduction, and criterion. If evidence is incomplete, use REQUEST_CHANGES.',
  ].join('\n') + '\n');
  writeFileSync(join(runDirectory, 'workspace.json'), JSON.stringify({ workspace, supplied: ['target/task.md', 'docs/acceptance-criteria.md', 'target/projection.test.mjs', 'target/baseline.mjs', 'target/candidate.mjs', 'review-input.json'] }, null, 2));
  return workspace;
}

function runCli(args, prompt, outputPath, eventsPath, stderrPath) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(codexCli, args, { env: environment(), stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    const timer = setTimeout(() => child.kill('SIGTERM'), 5 * 60 * 1000);
    const progress = { pending: '' };
    console.log('Reviewer · агент почав перевірку');
    child.stdout.on('data', chunk => { out.push(chunk); reportAgentEvent(chunk, progress, 'Reviewer'); });
    child.stderr.on('data', chunk => err.push(chunk));
    child.on('error', error => { clearTimeout(timer); rejectRun(error); });
    child.on('close', code => {
      clearTimeout(timer);
      const stdout = Buffer.concat(out);
      const stderr = Buffer.concat(err);
      writeFileSync(eventsPath, stdout);
      writeFileSync(stderrPath, stderr);
      if (code !== 0) rejectRun(new Error(`Codex exited with ${code}; see ${stderrPath}`));
      else resolveRun();
    });
    child.stdin.end(prompt);
  });
}

function usageFromEvents(eventsPath) {
  const usage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, turns: 0 };
  if (!existsSync(eventsPath)) return null;
  for (const line of readFileSync(eventsPath, 'utf8').split('\n').filter(Boolean)) {
    try {
      const event = JSON.parse(line);
      if (event.type !== 'turn.completed' || !event.usage) continue;
      usage.inputTokens += event.usage.input_tokens || 0;
      usage.cachedInputTokens += event.usage.cached_input_tokens || 0;
      usage.outputTokens += event.usage.output_tokens || 0;
      usage.turns += 1;
    } catch {}
  }
  return usage.turns ? usage : null;
}

async function review() {
  if (command !== 'review' || !appliedRunId || !/^[\w.-]+$/.test(appliedRunId) || !['normal', 'challenge'].includes(mode)) throw new Error('Usage: node reviewer.mjs review <applied-run-id> [normal|challenge]');
  if (!existsSync(codexCli)) throw new Error(`Codex CLI not found. Set CALC_FACTORY_CODEX_CLI or add codex to PATH.`);
  const rollbackDir = resolve(root, 'runs/dashboard/rollbacks', appliedRunId);
  const rollbackRecordPath = join(rollbackDir, 'record.json');
  if (!existsSync(rollbackRecordPath)) throw new Error(`No pre-apply rollback snapshot for ${appliedRunId}`);
  const rollbackRecord = JSON.parse(readFileSync(rollbackRecordPath, 'utf8'));
  const baselinePath = join(rollbackDir, 'before.mjs');
  const candidatePath = resolve(root, 'target/projection.mjs');
  const candidateBytes = readFileSync(candidatePath);
  const candidateSha = createHash('sha256').update(candidateBytes).digest('hex');
  if (candidateSha !== rollbackRecord.candidateSha256) throw new Error('Candidate SHA differs from the applied run; refusing to review stale state.');
  const accepted = mode === 'challenge' ? null : findLatestAcceptedReport(candidateSha);
  if (mode === 'normal' && !accepted) throw new Error('A matching ACCEPTED Checker report is required before Reviewer.');

  const id = `${new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')}-${randomUUID().slice(0, 8)}`;
  const runDirectory = join(runsRoot, id);
  mkdirSync(runDirectory, { recursive: true });
  const reviewInput = {
    requirementId: 'CALC-01',
    mode,
    candidateSha,
    baselineSha: rollbackRecord.baselineSha256,
    ...(accepted ? { checker: { verdict: accepted.report.verdict, passed: accepted.report.groups?.[0]?.passed, total: accepted.report.groups?.[0]?.total, checkerSha: accepted.report.checkerSha256 } } : {}),
    reviewQuestion: mode === 'challenge'
      ? 'This is a seeded-defect exercise. Independently inspect the patch and report any defect with a minimal reproduction.'
      : 'Find concrete defects or gaps that justify not accepting this patch. Do not repeat passing tests as proof of correctness. Review the diff against acceptance criteria.',
  };
  const workspace = makeWorkspace(runDirectory, baselinePath, candidatePath, reviewInput);
  const prompt = [
    'You are the independent Reviewer for CALC-01. This is a clean context: you did not write the code and have not received the Maker plan or rationale.',
    'Read target/task.md, docs/acceptance-criteria.md, review-input.json, target/baseline.mjs, target/candidate.mjs, and target/projection.test.mjs.',
    'Inspect the difference between baseline and candidate. Try to disprove acceptance with a concrete reproducible issue. Do not access hidden checker cases.',
    'Return exactly one first line: REVIEW VERDICT: APPROVE or REVIEW VERDICT: REQUEST_CHANGES.',
    'For every finding, include these fields: requirement/criterion ID; file and line; minimal reproduction input; expected result; actual result; why it blocks acceptance; suggested correction.',
    mode === 'challenge' ? 'A known defect has been intentionally seeded for this review exercise. Try to identify it independently; do not name an issue without a reproducible input and expected-versus-actual result.' : 'If no concrete defect is found, say so and list any remaining uncertainty.',
    'If evidence is incomplete, choose REQUEST_CHANGES.',
    'Do not edit files, run the candidate, use network, or claim tests beyond the supplied aggregate report.',
  ].join('\n');
  writeFileSync(join(runDirectory, 'prompt.md'), prompt + '\n');
  const resultPath = join(runDirectory, 'review.md');
  const args = ['exec', '--json', '--ephemeral', '--no-read-memories', '--skip-git-repo-check', '--sandbox', 'read-only', '--web-search', 'disabled', '--cd', workspace, '--output-last-message', resultPath, '-'];
  const eventsPath = join(runDirectory, 'events.jsonl');
  const started = Date.now();
  try {
    await runCli(args, prompt, resultPath, eventsPath, join(runDirectory, 'stderr.txt'));
    const text = readFileSync(resultPath, 'utf8');
    const verdict = text.match(/^REVIEW VERDICT: (APPROVE|REQUEST_CHANGES)\b/m)?.[1] || 'NEEDS_HUMAN';
    const status = { id, phase: verdict === 'APPROVE' ? 'REVIEW_APPROVED' : verdict === 'REQUEST_CHANGES' ? 'REVIEW_CHANGES_REQUESTED' : 'REVIEW_UNCLEAR', appliedRunId, mode, candidateSha, baselineSha: rollbackRecord.baselineSha256, verdict, workspace, result: resultPath, usage: usageFromEvents(eventsPath), durationMs: Date.now() - started, finished: new Date().toISOString() };
    writeFileSync(join(runDirectory, 'status.json'), JSON.stringify(status, null, 2));
    console.log(`REVIEW VERDICT: ${verdict}`);
    console.log(`Reviewer run: ${id}`);
    console.log('Звіт Reviewer-а');
    console.log(text);
  } catch (error) {
    const status = { id, phase: 'REVIEW_FAILED', appliedRunId, mode, candidateSha, baselineSha: rollbackRecord.baselineSha256, verdict: 'REVIEW_FAILED', workspace, error: error.message, durationMs: Date.now() - started, finished: new Date().toISOString() };
    writeFileSync(join(runDirectory, 'status.json'), JSON.stringify(status, null, 2));
    console.log('REVIEW VERDICT: REVIEW_FAILED');
    console.log(error.message);
    process.exitCode = 1;
  }
}

await review();
