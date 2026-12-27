// The factory's gates. Run from homework/. See "Gates" in factory/AGENTS.md.
//   node factory/scripts/gate.mjs hash
//   node factory/scripts/gate.mjs pre-review US-001
//   node factory/scripts/gate.mjs review US-001                      (starts FE-checker)
//   node factory/scripts/gate.mjs handoff US-001 --summary "<text>"  (checks, then writes the request)
//   node factory/scripts/gate.mjs wait US-001                        (up to 600 seconds)
//   node factory/scripts/gate.mjs commit US-001 --title "<text>"
// Exit codes: 0 passed, 1 not passed, 2 stop and ask the human, 64 wrong use.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { print } from '../hooks/shared.mjs';
import { APP, FACTORY, WORKSPACE, answer, approvedHash, change, git, list, read, requests, short, story, writeJson } from './gate-lib.mjs';

const WAIT_SECONDS = 600;
const MODEL = 'gpt-6.3-astra';
const EFFORT = 'medium';

const say = (text) => print(`[gate] ${text}\n`);
const end = (code, text) => {
  if (text) say(text);
  process.exit(code);
};

const [action, id, ...rest] = process.argv.slice(2);
const option = (name) => {
  const i = rest.indexOf(`--${name}`);
  return i < 0 ? null : rest[i + 1]?.trim() || null;
};

// Runs one check through the attempt counter, so that failures are counted.
function runCheck(name, us) {
  const config = existsSync(join(FACTORY, 'checks.json')) ? JSON.parse(read('factory/checks.json'))[name] : null;
  const started = Date.now();
  const result = spawnSync(process.execPath, [join(FACTORY, 'hooks', 'attempts.mjs'), 'run', us, name], { cwd: WORKSPACE, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  print(`${result.stdout}${result.stderr}`);
  const check = { name, command: config?.command ?? null, exitCode: result.status, seconds: Math.round((Date.now() - started) / 1000) };
  if (name === 'unit-tests' && config?.report && existsSync(join(WORKSPACE, APP, config.report))) {
    const tests = JSON.parse(readFileSync(join(WORKSPACE, APP, config.report), 'utf8')).testResults.flatMap((f) => f.assertionResults ?? []);
    const count = (...states) => tests.filter((t) => states.includes(t.status)).length;
    Object.assign(check, { passed: count('passed'), failed: count('failed'), skipped: count('skipped', 'pending', 'todo', 'disabled') });
  }
  return check;
}

const gateFile = (gate, us, hash) => `factory/gates/${us.id}_${gate}_${short(hash)}.json`;
function finish(gate, us, diff, checks, problems) {
  const passed = problems.length === 0;
  writeJson(gateFile(gate, us, diff.sha256), {
    gate, story: us.id, storySha256: us.sha256, changeSha256: diff.sha256, baseCommit: diff.baseCommit, createdAt: new Date().toISOString(), passed, checks, problems,
  });
  problems.forEach((p) => say(`problem: ${p}`));
  say(`${gate} gate for ${us.id}, change ${short(diff.sha256)}: ${passed ? 'PASSED' : 'NOT PASSED'}`);
  return passed;
}

function preReview(us) {
  const diff = change();
  const checks = [];
  const problems = [];
  if (!diff.files.length) problems.push(`nothing has changed in ${APP}/`);
  // Cheapest first, and stop at the first failure.
  for (const name of problems.length ? [] : ['eslint', 'typecheck', 'unit-tests']) {
    const check = runCheck(name, us.id);
    checks.push(check);
    if (check.exitCode !== 0) problems.push(`${name} failed with exit code ${check.exitCode}`);
    else if (name === 'unit-tests' && !check.passed) problems.push('no unit test ran');
    if (problems.length) break;
  }
  if (change().sha256 !== diff.sha256) problems.push('the code changed while the checks ran');
  return finish('pre-review', us, diff, checks, problems);
}

function gateResult(gate, us, diff) {
  const path = gateFile(gate, us, diff.sha256);
  if (!existsSync(join(WORKSPACE, path))) return null;
  const r = JSON.parse(read(path));
  return r.passed && r.storySha256 === us.sha256 && r.changeSha256 === diff.sha256 && r.baseCommit === diff.baseCommit ? r : null;
}

const REVIEWS = 'factory/reviews/fe-checker';
function lastReview(us) {
  const name = list(REVIEWS)
    .map((n) => /^(US-\d+)_(\d+)_([0-9a-f]{12})\.md$/.exec(n))
    .filter((m) => m?.[1] === us.id)
    .sort((a, b) => a[2] - b[2])
    .at(-1);
  if (!name) return null;
  const path = `${REVIEWS}/${name[0]}`;
  return { path, number: Number(name[2]), hash: name[3], objections: Number(/^OBJECTIONS: (\d+)\s*$/.exec(read(path).split('\n')[0])?.[1] ?? NaN) };
}

function review(us) {
  const diff = change();
  const gate = gateResult('pre-review', us, diff);
  if (!gate) end(1, 'the pre-review gate has not passed for exactly this change. FE-checker does not start.');
  const number = (lastReview(us)?.number ?? 0) + 1;
  const path = `${REVIEWS}/${us.id}_${number}_${short(diff.sha256)}.md`;
  const draft = join(WORKSPACE, `${path}.tmp`);
  mkdirSync(join(WORKSPACE, REVIEWS), { recursive: true });
  rmSync(draft, { force: true });
  const prompt = `You are FE-checker. Read factory/roles/fe-checker.md and follow "Instructions for FE-checker".

Story: ${us.path}, SHA-256 ${us.sha256}
Base commit: ${diff.baseCommit}
Change hash: ${diff.sha256}
Changed files:
${diff.files.map((f) => `- ${f.status}: ${f.path}`).join('\n')}
TDD evidence: factory/logs/tdd.md
Gate results:
${gate.checks.map((c) => `- ${JSON.stringify(c)}`).join('\n')}
Mutation results: ${existsSync(join(FACTORY, 'logs', 'mutation.md')) ? 'factory/logs/mutation.md' : 'not available'}
Earlier FE-checker reviews of this story: ${number > 1 ? `${REVIEWS}/${us.id}_*.md` : 'none'}
`;
  say(`FE-checker (${MODEL}, ${EFFORT}) is reviewing change ${short(diff.sha256)}. This can take several minutes.`);
  // The shell is needed on Windows, where codex is a .cmd file. Every argument is fixed or a checked name.
  const args = ['exec', '-m', MODEL, '-c', `model_reasoning_effort=${EFFORT}`, '--sandbox', 'read-only', '-c', 'approval_policy=never', '-o', `"${draft}"`, '-'];
  const result = spawnSync(`codex ${args.join(' ')}`, { cwd: WORKSPACE, shell: true, input: prompt, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (result.status !== 0 || !existsSync(draft)) {
    rmSync(draft, { force: true });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    print(output.slice(-1500));
    if (/model_not_found|not supported when using Codex/.test(output)) end(2, `Codex cannot use ${MODEL}. Stop and tell the human. Do not use another model.`);
    if (/hit your usage limit/i.test(output)) end(2, 'the Codex usage limit is reached, so there is no review. Stop and tell the human, with the reset time shown above. Do not run it again before then.');
    end(1, `there is no review: Codex ended with exit code ${result.status}. Log the failure, then run it again.`);
  }
  const text = readFileSync(draft, 'utf8');
  if (!/^OBJECTIONS: \d+\s*$/.test(text.split('\n')[0])) {
    print(text.slice(0, 1500));
    rmSync(draft);
    end(1, 'there is no review: the answer does not start with "OBJECTIONS: <number>". Log the failure, then run it again.');
  }
  renameSync(draft, join(WORKSPACE, path));
  if (change().sha256 !== diff.sha256) say('the code changed during the review, so this review no longer applies.');
  const { objections } = lastReview(us);
  end(objections === 0 ? 0 : 1, `${path}: ${objections} objection(s)`);
}

const isUi = (f) => f.sha256 && (/\.(html|s?css)$/.test(f.path) || (/(?<!\.spec)\.ts$/.test(f.path) && /@Component\s*\(/.test(read(f.path))));

function handoff(us) {
  const summary = option('summary');
  if (!summary) end(64, 'add --summary "<what changed, in one or two sentences>"');
  const diff = change();
  const problems = [];
  const gate = gateResult('pre-review', us, diff);
  const checked = lastReview(us);
  const approved = approvedHash(us.id);
  const shots = list('factory/reviews/screenshots').filter((n) => n.startsWith(`${us.id}_`) && n.endsWith(`_${short(diff.sha256)}.png`)).map((n) => `factory/reviews/screenshots/${n}`);

  if (approved !== us.sha256) problems.push(approved ? 'the story changed after the human approved it' : 'the human has not approved this story');
  if (!gate) problems.push('the pre-review gate has not passed for exactly this change');
  if (!checked) problems.push('there is no FE-checker review');
  else {
    if (checked.hash !== short(diff.sha256)) problems.push('the code changed after the last FE-checker review');
    if (checked.objections !== 0) problems.push(`the last FE-checker review has ${checked.objections} objection(s)`);
  }
  const crlf = diff.files.filter((f) => f.sha256 && /\.(ts|html|s?css|json|md|m?js)$/.test(f.path) && read(f.path).includes('\r\n'));
  if (us.text.includes('\r\n')) crlf.push(us);
  if (crlf.length) problems.push(`these files use Windows line endings, which git changes later: ${crlf.map((f) => f.path).join(', ')}`);

  if (!us.criteria.length) problems.push(`the story has no acceptance criteria named ${us.id}-AC<number>`);
  const record = (name) => (existsSync(join(FACTORY, 'logs', name)) ? read(`factory/logs/${name}`) : '');
  const tests = git('ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', APP).split('\0').filter((p) => /\.(spec|test)\.ts$/.test(p) && existsSync(join(WORKSPACE, p))).map(read).join('\n');
  const names = (text, ac) => new RegExp(`${ac}(?!\\d)`).test(text);
  for (const ac of us.criteria) {
    if (!names(tests, ac)) problems.push(`no test names ${ac}`);
    if (!names(record('tdd.md'), ac)) problems.push(`factory/logs/tdd.md has no red run for ${ac}`);
  }
  if (!record('traceability.md').includes(short(diff.sha256))) problems.push(`factory/logs/traceability.md does not mention change ${short(diff.sha256)}`);
  if (diff.files.some(isUi) && !shots.length) problems.push('the change affects the UI, but there is no screenshot of it');

  const checks = gate?.checks.slice() ?? [];
  // The build is the slowest check, so it runs only when everything else is in order.
  if (!problems.length) {
    const build = runCheck('build', us.id);
    checks.push(build);
    if (build.exitCode !== 0) problems.push(`build failed with exit code ${build.exitCode}`);
    if (change().sha256 !== diff.sha256) problems.push('the code changed while the build ran');
  }
  if (!finish('handoff', us, diff, checks, problems)) process.exit(1);

  const earlier = requests(us.id).at(-1);
  if (earlier && !answer(earlier.id) && !option('resend')) end(2, `the request ${earlier.id} has no answer. Ask the human before sending another, then add --resend "<the human's words>".`);
  const requestId = `${us.id}_r${(earlier?.round ?? 0) + 1}_${short(diff.sha256)}`;
  writeJson(`factory/handoff/requests/${requestId}.json`, {
    schemaVersion: 1,
    id: requestId,
    status: 'PENDING_REVIEW',
    createdAt: new Date().toISOString(),
    story: { id: us.id, path: us.path, sha256: us.sha256 },
    change: { sha256: diff.sha256, baseCommit: diff.baseCommit, summary, files: diff.files },
    checks,
    evidence: { feCheckerReview: checked.path, tddLog: 'factory/logs/tdd.md', screenshots: shots },
    previousRequest: earlier?.id ?? null,
    ...(option('resend') && { resend: option('resend') }),
  });
  end(0, `request written: factory/handoff/requests/${requestId}.json. Now run "wait ${us.id}".`);
}

// Checks the answer to the latest request against the code as it is now.
function verdict(us) {
  const request = requests(us.id).at(-1);
  if (!request) end(1, `there is no review request for ${us.id}`);
  const a = answer(request.id);
  if (!a) return { request, state: 'none' };
  if (a.problems.length) end(2, `the answer to ${request.id} is not valid: ${a.problems.join('; ')}. Stop and ask the human. Do not repair it.`);
  if (a.verdict === 'FAIL') return { request, a, state: 'FAIL' };
  const same = change().sha256 === a.changeSha256 && us.sha256 === a.storySha256;
  return { request, a, state: same ? 'PASS' : 'stale' };
}

function wait(us) {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    const { request, a, state } = verdict(us);
    if (state === 'PASS') end(0, `PASS for ${request.id}. Now run "commit ${us.id}".`);
    if (state === 'stale') end(1, `PASS for ${request.id}, but the code or story has changed since. Run the gates again and send a new request.`);
    if (state === 'FAIL') {
      for (const c of a.comments) say(`${c.id} ${c.file ?? 'general'}${c.line ? `:${c.line}` : ''}: ${c.problem} Reproduce: ${c.reproduce}`);
      end(1, `FAIL for ${request.id} with ${a.comments.length} comment(s)`);
    }
    const created = Date.parse(JSON.parse(read(`factory/handoff/requests/${request.id}.json`)).createdAt);
    const left = WAIT_SECONDS * 1000 - (Date.now() - created);
    if (left <= 0) end(2, `no answer to ${request.id} within ${WAIT_SECONDS} seconds. Stop and ask the human.`);
    Atomics.wait(pause, 0, 0, Math.min(5000, left));
  }
}

function commit(us) {
  const title = option('title');
  if (!title || /[\r\n]/.test(title)) end(64, 'add --title "<one line>"');
  const { request, state } = verdict(us);
  if (state !== 'PASS') end(1, `there is no valid PASS for exactly this change (${request.id}: ${state}). Nothing was committed.`);
  const branch = git('branch', '--show-current').trim();
  if (branch !== 'homework') end(2, `the current branch is "${branch}", not "homework". Nothing was committed.`);
  if (git('diff', '--cached', '--name-only').trim()) end(2, 'something is already staged. Ask the human what to do with it. Nothing was committed.');
  const paths = [APP, 'factory', 'openspec'].filter((p) => existsSync(join(WORKSPACE, p)));
  git('add', '--', ...paths);
  git('commit', '-q', '-m', `${us.id}: ${title}`, '-m', `Story: ${us.id} ${us.sha256}\nChange: ${request.id.slice(-12)}\nReview: ${request.id} PASS`);
  end(0, `committed ${git('rev-parse', '--short', 'HEAD').trim()} on ${branch}. The human reviews and pushes.`);
}

const actions = { 'pre-review': (us) => end(preReview(us) ? 0 : 1), review, handoff, wait, commit };
try {
  if (action === 'hash') {
    const diff = change();
    diff.files.forEach((f) => say(`${f.status}: ${f.path}`));
    end(0, `change hash: ${diff.sha256}`);
  }
  if (!Object.hasOwn(actions, action ?? '') || !/^US-\d+$/.test(id ?? '')) end(64, 'Usage: gate.mjs hash | <pre-review|review|handoff|wait|commit> US-<number>');
  actions[action](story(id));
} catch (error) {
  end(1, `the gate could not run: ${error.message}`);
}
