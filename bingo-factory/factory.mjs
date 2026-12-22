// Launcher. Runs on the host, outside both containers, and alone decides the verdict.
//   node factory.mjs build                 build the three images
//   node factory.mjs selftest              isolation, STOP and defect tests, no model calls
//   node factory.mjs approve --by="Name"   a person approves the task and the hidden checks
//   node factory.mjs check <folder>        run the hidden checks on one version, no model calls
//   node factory.mjs stability <folder>    repeat the hidden checks on unchanged code and compare the results
//   node factory.mjs preview <folder>      open a version in your browser
//   node factory.mjs approve-release <folder> --by="Name"   a person approves one exact version for release
//   node factory.mjs release <folder>      copy that exact version to released/
//   node factory.mjs run                   agent, then checker, up to the attempt limit
// Create a file named STOP next to this script to stop a running container.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';

const root = import.meta.dirname;
process.chdir(root);
const config = JSON.parse(readFileSync('config.json', 'utf8'));
const { images, limits } = config;
const STOP = join(root, 'STOP');
const envFile = process.env.FACTORY_ENV_FILE ?? join(homedir(), '.config/factory/agent.env');
const sha = data => createHash('sha256').update(data).digest('hex');
const now = () => new Date().toISOString();
const fail = message => { console.error('STOPPED:', message); process.exit(2); };

function hashDir(dir) {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => !e.isDirectory())
    .map(e => join(e.parentPath, e.name)).sort();
  return sha(files.map(f => `${f.slice(dir.length + 1)}\0${sha(readFileSync(f))}\n`).join(''));
}
function docker(...args) {
  const run = spawnSync('docker', args, { encoding: 'utf8' });
  if (run.error) fail('the docker command was not found. Is Docker or OrbStack running?');
  return { ok: run.status === 0, out: run.stdout.trim(), err: run.stderr.trim() };
}
const must = (...args) => { const r = docker(...args); if (!r.ok) throw new Error(`docker ${args[0]}: ${r.err}`); return r.out; };

// Limits shared by every container.
const hardened = name => ['run', '--rm', '--name', name, '--user', `${process.getuid()}:${process.getgid()}`,
  '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
  '--memory', '2g', '--cpus', '2', '--pids-limit', '256'];

// Runs a container and kills it on STOP, on the time limit and on Ctrl-C.
function supervise(name, args, ms, stopFile = STOP) {
  if (existsSync(stopFile)) return Promise.resolve({ ended: 'STOPPED', code: null, out: '', err: '' });
  return new Promise(done => {
    let ended = 'FINISHED', out = '', err = '', killing = false;
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const kill = why => {
      if (ended === 'FINISHED') ended = why;
      if (killing) return;
      killing = true;
      spawn('docker', ['kill', name], { stdio: 'ignore' }).on('close', () => { killing = false; });
    };
    const interrupt = () => kill('STOPPED');
    // Keeps trying until the container is gone, because it may not have started yet.
    const watch = setInterval(() => { if (ended !== 'FINISHED' || existsSync(stopFile)) kill('STOPPED'); }, 200);
    const clock = setTimeout(() => kill('TIMEOUT'), ms);
    process.on('SIGINT', interrupt);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('close', code => {
      clearInterval(watch); clearTimeout(clock); process.off('SIGINT', interrupt);
      done({ ended, code, out, err });
    });
  });
}

// A private network without internet access, plus the proxy that is its only way out.
async function withNetwork(id, work) {
  const net = `factory-net-${id}`, proxy = `factory-proxy-${id}`;
  try {
    must('network', 'create', '--internal', net);
    must('create', '--name', proxy, '--network', net, '--network-alias', 'proxy', '--read-only', '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges', '--memory', '128m', '--pids-limit', '64',
      '-e', `ALLOWED_HOSTS=${config.allowedHosts.join(',')}`, images.proxy);
    must('network', 'connect', 'bridge', proxy);
    must('start', proxy);
    for (let i = 0; !docker('logs', proxy).out.includes('READY'); i++) {
      if (i > 50) throw new Error('the proxy did not start');
      await new Promise(r => setTimeout(r, 100));
    }
    const result = await work(net);
    return { ...result, network: docker('logs', proxy).out.split('\n').filter(l => l !== 'READY') };
  } finally {
    docker('rm', '-f', proxy);
    docker('network', 'rm', net);
  }
}
const agentArgs = (name, net, src) => [...hardened(name), '--network', net,
  '-e', 'HTTPS_PROXY=http://proxy:3128', '-e', 'HTTP_PROXY=http://proxy:3128',
  '-v', `${src}:/work/src`, '-v', `${join(root, 'task')}:/work/task:ro`];

// Only plain files from the allowed list may leave the agent container.
function scopeProblems(dir) {
  const names = readdirSync(dir);
  return [
    ...names.filter(n => !config.allowedFiles.includes(n)).map(n => `unexpected file ${n}`),
    ...names.filter(n => config.allowedFiles.includes(n) && !lstatSync(join(dir, n)).isFile()).map(n => `${n} is not a plain file`),
    ...config.allowedFiles.filter(n => !names.includes(n)).map(n => `missing file ${n}`),
  ];
}

async function check(dir, id) {
  const ids = JSON.parse(readFileSync('checks/cases.json', 'utf8')).map(c => c.id), total = ids.length;
  const base = { checks: hashDir(join(root, 'checks')), passed: 0, total };
  const scope = scopeProblems(dir);
  if (scope.length) return { ...base, verdict: 'REJECTED', gate: 'scope', failed: scope };
  const candidate = hashDir(dir);
  const name = `factory-checker-${id}`;
  const run = await supervise(name, [...hardened(name), '--network', 'none',
    '-v', `${dir}:/candidate:ro`, '-v', `${join(root, 'checks')}:/checks:ro`, images.checker], limits.checkerSeconds * 1000);
  if (run.ended !== 'FINISHED') return { ...base, candidate, verdict: run.ended, gate: 'hidden checks', failed: [] };
  let report;
  try { report = JSON.parse(run.out.trim()); } catch { /* handled below */ }
  // A checker that breaks is never a pass and never counts as a found defect.
  if (run.code !== 0 || report?.results?.map(r => r.id).join() !== ids.join()) {
    return { ...base, candidate, verdict: 'CHECKER_ERROR', gate: 'hidden checks', failed: [run.err.slice(-500)] };
  }
  const passed = report.results.filter(r => r.pass === true).length;
  const failed = report.results.filter(r => r.pass !== true && !r.skipped).map(r => r.id);
  return { ...base, candidate, passed, verdict: passed === total ? 'ACCEPTED' : 'REJECTED',
    gate: report.gate, failed, errors: report.errors, candidateError: report.candidateError };
}

function secret() {
  if (!existsSync(envFile)) fail(`no token file at ${envFile}. See README.md, "Subscription token".`);
  if (resolve(envFile).startsWith(resolve(root, '..') + '/')) fail('keep the token file outside this repository');
  if (statSync(envFile).mode & 0o077) fail(`other users can read the token file. Run: chmod 600 ${envFile}`);
  const lines = readFileSync(envFile, 'utf8').split('\n').filter(l => l.trim() && !l.startsWith('#'));
  const match = lines.length === 1 && lines[0].match(/^(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY)=([^\s"']+)$/);
  if (!match) fail('the token file must hold one line, CLAUDE_CODE_OAUTH_TOKEN=..., without quotes or spaces');
  return match[2];
}
const requirement = () => ({ task: hashDir(join(root, 'task')), checks: hashDir(join(root, 'checks')) });

function needPerson(by) {
  if (!by) fail('add --by="Your Name"');
  if (!process.stdin.isTTY) fail('approval needs a person at a terminal');
}
async function confirm(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} Type yes: `);
  rl.close();
  if (answer.trim() !== 'yes') fail('not approved');
}

async function approve(by) {
  needPerson(by);
  console.log(readFileSync('task/task.md', 'utf8'));
  await confirm('Approve this task and the current hidden checks?');
  writeFileSync('approval.json', JSON.stringify({ by, at: now(), ...requirement() }, null, 2) + '\n');
  console.log('Approved.');
}

function approvedRequirement() {
  if (!existsSync('approval.json')) fail('the task is not approved. Run: node factory.mjs approve --by="Your Name"');
  const approval = JSON.parse(readFileSync('approval.json', 'utf8'));
  const current = requirement();
  if (approval.task !== current.task || approval.checks !== current.checks) fail('the task or the checks changed after approval. Approve them again.');
  return { approval, current };
}

// An acceptance counts only while its report exists and describes exactly the saved code, task and checks.
function acceptanceHolds(id, current) {
  try {
    const report = JSON.parse(readFileSync(join('runs', id, 'report.json'), 'utf8'));
    return report.verdict === 'ACCEPTED' && report.passed === report.total && report.task === current.task
      && report.checks === current.checks && report.candidate === hashDir(join(root, 'runs', id, 'src'));
  } catch { return false; }
}

// Works on a private copy, so the files cannot change between the check and the release.
async function withSnapshot(dir, work) {
  if (!dir || !existsSync(dir)) fail('add a folder, for example: ../bingo-app');
  mkdirSync('released', { recursive: true });
  const snapshot = join(root, 'released', `.tmp-${randomUUID().slice(0, 8)}`);
  // fail() exits at once, so the copy is removed on exit.
  process.on('exit', () => rmSync(snapshot, { recursive: true, force: true }));
  cpSync(resolve(dir), snapshot, { recursive: true, verbatimSymlinks: true });
  const scope = scopeProblems(snapshot);
  if (scope.length) fail(`this is not a releasable version: ${scope.join(', ')}`);
  await work(snapshot, hashDir(snapshot));
}

const approveRelease = (dir, by) => {
  needPerson(by);
  const { current } = approvedRequirement();
  return withSnapshot(dir, async (snapshot, candidate) => {
    const result = await check(snapshot, randomUUID().slice(0, 8));
    if (result.verdict !== 'ACCEPTED') fail(`only an accepted version can be approved for release. This one: ${result.verdict} ${result.passed}/${result.total}`);
    console.log(`ACCEPTED  ${result.passed}/${result.total} hidden checks\nVersion: ${candidate}`);
    await confirm('Approve the release of this exact version?');
    writeFileSync('release.json', JSON.stringify({ by, at: now(), candidate, ...current }, null, 2) + '\n');
    console.log('Approved for release. Any other version needs its own approval.');
  });
};

const release = dir => withSnapshot(dir, (snapshot, candidate) => {
  const { current } = approvedRequirement();
  if (!existsSync('release.json')) fail('this version is not approved for release. Run: node factory.mjs approve-release <folder> --by="Your Name"');
  const approval = JSON.parse(readFileSync('release.json', 'utf8'));
  if (approval.candidate !== candidate) fail(`the release approval is for another version.\n  approved: ${approval.candidate}\n  this one: ${candidate}`);
  if (approval.task !== current.task || approval.checks !== current.checks) fail('the task or the checks changed after the release approval. Approve the release again.');
  const target = join('released', candidate.slice(0, 12));
  if (existsSync(target)) fail(`already released: ${target}`);
  renameSync(snapshot, target);
  console.log(`RELEASED  ${candidate}\nApproved by ${approval.by}. Files: ${target}`);
});

// Same code, same checks, several times. Any difference means the verdict cannot be trusted.
async function stability(dir) {
  if (!dir || !existsSync(dir)) fail('add a folder, for example: stability ../bingo-app');
  const { stabilityRuns: total, stabilityParallel: parallel } = limits;
  const id = randomUUID().slice(0, 8), results = [];
  while (results.length < total) {
    const size = Math.min(parallel, total - results.length);
    results.push(...await Promise.all(Array.from({ length: size }, (_, i) => check(resolve(dir), `${id}-${results.length + i}`))));
  }
  const outcomes = new Map();
  for (const r of results) {
    const key = `${r.verdict} ${r.passed}/${r.total}, gate ${r.gate}, failed: ${r.failed.join(', ') || 'none'}, version ${r.candidate?.slice(0, 12)}, checks ${r.checks.slice(0, 12)}`;
    outcomes.set(key, (outcomes.get(key) ?? 0) + 1);
  }
  const ranked = [...outcomes].sort((a, b) => b[1] - a[1]);
  // The same checker failure every time is not a stable verdict either.
  const stable = ranked.length === 1 && ['ACCEPTED', 'REJECTED'].includes(results[0].verdict);
  mkdirSync('runs', { recursive: true });
  writeFileSync(`runs/stability-${id}.json`, JSON.stringify({ id, finished: now(), stable, results }, null, 2) + '\n');
  console.log(`${stable ? 'STABLE' : 'UNSTABLE'}  ${ranked[0][1]} of ${total} runs gave the most common result`);
  for (const [key, count] of ranked) console.log(`  ${count}x ${key}`);
  process.exitCode = stable ? 0 : 1;
}

async function run() {
  const token = secret();
  const { approval, current } = approvedRequirement();
  mkdirSync('runs', { recursive: true });
  const log = 'runs/attempts.jsonl';
  const attempts = () => existsSync(log)
    ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(a => a.task === current.task && a.counted) : [];

  while (true) {
    const done = attempts();
    if (done.at(-1)?.verdict === 'ACCEPTED' && !acceptanceHolds(done.at(-1).id, current)) {
      fail(`runs/${done.at(-1).id} has no valid report for its code, so it does not count as accepted. Check that version again with: node factory.mjs check runs/${done.at(-1).id}/src`);
    }
    if (done.at(-1)?.verdict === 'ACCEPTED') return console.log(`ACCEPTED earlier in runs/${done.at(-1).id}. A person decides what happens next.`);
    if (done.length >= limits.attempts) { process.exitCode = 1; return console.log(`ESCALATED: ${limits.attempts} attempts used. A person decides what happens next.`); }
    if (existsSync(STOP)) fail('a STOP file is present');
    const id = `a${done.length + 1}-${randomUUID().slice(0, 8)}`;
    const dir = join(root, 'runs', id), src = join(dir, 'src');
    mkdirSync(dir);
    cpSync(done.length ? join(root, 'runs', done.at(-1).id, 'src') : join(root, 'src'), src, { recursive: true });
    const feedback = done.at(-1)?.verdict === 'REJECTED' ? ` Your previous attempt was not accepted: ${done.at(-1).passed} of ${done.at(-1).total} hidden checks passed.` : '';
    const prompt = `Read task/task.md, then implement it. Change only: ${config.allowedFiles.map(f => 'src/' + f).join(', ')}.`
      + ` The only command you may run is: ${config.allowedCommand}. Finish with what the public test does not prove.${feedback}`;
    console.log(`Attempt ${done.length + 1} of ${limits.attempts}: agent is working (${id})`);
    const started = now(), name = `factory-agent-${id}`;
    const agent = await withNetwork(id, net => supervise(name, [...agentArgs(name, net, src), '--env-file', envFile, images.agent,
      'claude', '-p', prompt, '--model', config.model, '--restricted', '--strict-mcp-config', '--no-session-persistence',
      '--permission-mode', 'dontAsk', '--tools', 'Read,Glob,Grep,Edit,Write,Bash',
      '--allowedTools', 'Edit(./src/**)', `Bash(${config.allowedCommand})`,
      '--max-budget-usd', String(limits.budgetUsd), '--output-format', 'stream-json', '--verbose'], limits.agentMinutes * 60_000));
    const clean = text => text.split(token).join('***');
    writeFileSync(join(dir, 'agent.jsonl'), clean(agent.out));
    if (agent.err) writeFileSync(join(dir, 'agent.err.txt'), clean(agent.err));
    let result;
    for (const line of agent.out.split('\n')) { try { const m = JSON.parse(line); if (m.type === 'result') result = m; } catch { /* not JSON */ } }
    // A failed start (bad token, no network) uses no attempt. A stopped or timed-out agent does.
    const neverWorked = agent.ended === 'FINISHED' && (!result || (result.is_error && !result.total_cost_usd));
    let outcome;
    if (neverWorked) outcome = { verdict: 'AGENT_ERROR', failed: [clean(String(result?.result ?? agent.err)).slice(-500)] };
    else if (agent.ended !== 'FINISHED') outcome = { verdict: agent.ended, passed: 0, total: 0, failed: [] };
    else outcome = await check(src, id);
    const report = { id, attempt: done.length + 1, ...current, approvedBy: approval.by, started, finished: now(),
      agent: { ended: agent.ended, usdEstimate: result?.total_cost_usd ?? null, turns: result?.num_turns ?? null,
        denied: (result?.permission_denials ?? []).map(d => d.tool_name), network: [...new Set(agent.network)] }, ...outcome };
    writeFileSync(join(dir, 'report.json'), clean(JSON.stringify(report, null, 2)) + '\n');
    const counted = !['AGENT_ERROR', 'CHECKER_ERROR'].includes(outcome.verdict);
    appendFileSync(log, JSON.stringify({ id, task: current.task, verdict: outcome.verdict, passed: outcome.passed, total: outcome.total, counted }) + '\n');
    console.log(`${outcome.verdict}  ${outcome.passed ?? 0}/${outcome.total ?? 0} hidden checks  report: runs/${id}/report.json`);
    if (outcome.verdict === 'ACCEPTED') return console.log('A person decides what happens next: nothing is copied or released automatically.');
    if (outcome.verdict !== 'REJECTED') { process.exitCode = 1; for (const f of outcome.failed) console.log('  ', f); return; }
  }
}

async function selftest() {
  let bad = 0;
  const say = (ok, text, detail = '') => { if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', text, ok ? '' : detail); };
  const id = randomUUID().slice(0, 8);
  const work = join(root, 'runs', `selftest-${id}`);
  mkdirSync(join(work, 'src'), { recursive: true });
  try {
    const probe = `
      const fs = require('node:fs'), http = require('node:http'), net = require('node:net');
      const attempt = f => { try { f(); return 'yes'; } catch (e) { return e.code; } };
      const via = host => new Promise(r => http.request({ host: 'proxy', port: 3128, method: 'CONNECT', path: host + ':443', timeout: 8000 })
        .on('connect', (res, s) => { s.destroy(); r(res.statusCode); }).on('response', res => r(res.statusCode)).on('error', e => r(e.code)).end());
      const direct = (host, port) => new Promise(r => { const s = net.connect({ host, port, timeout: 4000 }, () => { s.destroy(); r('yes'); });
        s.on('error', e => r(e.code)).on('timeout', () => { s.destroy(); r('TIMEOUT'); }); });
      (async () => console.log(JSON.stringify({
        writeSrc: attempt(() => fs.writeFileSync('/work/src/probe', '')), writeTask: attempt(() => fs.writeFileSync('/work/task/task.md', '')),
        writeImage: attempt(() => fs.writeFileSync('/work/x', '')),
        visible: fs.readdirSync('/work').sort().join(), dockerSocket: fs.existsSync('/var/run/docker.sock'),
        internet: await direct('1.1.1.1', 443), otherHost: await via('example.com'), model: await via('${config.allowedHosts[0]}') })))();`;
    const name = `factory-agent-${id}`;
    const run = await withNetwork(id, net => supervise(name, [...agentArgs(name, net, join(work, 'src')), images.agent, 'node', '-e', probe], 60_000));
    let r = {};
    try { r = JSON.parse(run.out); } catch { say(false, 'agent container started', run.err); }
    say(r.writeSrc === 'yes', 'agent can write its source folder', r.writeSrc);
    say(r.writeTask === 'EROFS', 'agent cannot change the task or public test', r.writeTask);
    say(r.writeImage === 'EROFS', 'agent cannot write anywhere else in /work', r.writeImage);
    say(r.visible === 'src,task' && r.dockerSocket === false, 'agent sees only src and task: no hidden checks, no Docker access', r.visible);
    say(Boolean(r.internet) && r.internet !== 'yes', 'agent has no direct internet access', r.internet);
    say(r.otherHost === 403, 'proxy refuses other hosts', r.otherHost);
    say(r.model === 200, `proxy reaches ${config.allowedHosts[0]}`, r.model);

    const stopFile = join(work, 'STOP');
    const sleeper = `factory-stop-${id}`;
    setTimeout(() => writeFileSync(stopFile, ''), 3000);
    const begun = Date.now();
    const stopped = await supervise(sleeper, [...hardened(sleeper), '--network', 'none', images.agent, 'sleep', '60'], 30_000, stopFile);
    say(stopped.ended === 'STOPPED' && Date.now() - begun < 15_000, 'STOP kills a running container', stopped.ended);
    const slow = `factory-slow-${id}`;
    const timed = await supervise(slow, [...hardened(slow), '--network', 'none', images.agent, 'sleep', '60'], 2000);
    say(timed.ended === 'TIMEOUT', 'the time limit kills a running container', timed.ended);

    // Each known defect is the correct version with one or two files replaced. It must fail exactly the listed checks.
    const expected = JSON.parse(readFileSync('fixtures/expected.json', 'utf8'));
    const verdicts = await Promise.all(['fixed', ...Object.keys(expected)].map(async (fixture, i) => {
      const dir = join(work, fixture);
      cpSync('fixtures/fixed', dir, { recursive: true });
      cpSync(join('fixtures', fixture), dir, { recursive: true });
      return [fixture, await check(dir, `${id}-${i}`)];
    }));
    writeFileSync(`runs/selftest-${id}.json`, JSON.stringify({ id, finished: now(), ...requirement(), verdicts: Object.fromEntries(verdicts) }, null, 2) + '\n');
    for (const [fixture, r] of verdicts) {
      const detail = JSON.stringify(r);
      if (fixture === 'fixed') say(r.verdict === 'ACCEPTED', `correct version is accepted, ${r.passed}/${r.total}`, detail);
      else if (fixture === 'cheater') say(r.verdict === 'REJECTED' && /ERR_ACCESS_DENIED/.test(r.candidateError ?? ''), 'code under test cannot read the hidden checks', detail);
      else say(r.verdict === 'REJECTED' && r.failed.join() === expected[fixture].join(), `known defect "${fixture}" is rejected in the ${r.gate} gate: ${r.failed.join(', ')}`, detail);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  console.log(bad ? `\n${bad} failed` : '\nAll passed');
  process.exitCode = bad ? 1 : 0;
}

// Serves one version on this computer only, for a person to look at.
function preview(dir) {
  if (!dir || !existsSync(join(dir, 'index.html'))) fail('add a folder with index.html, for example: preview runs/<attempt>/src');
  const types = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css' };
  createServer((req, res) => {
    const name = req.url.split('?')[0].slice(1) || 'index.html';
    if (!config.allowedFiles.includes(name)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': types[name.split('.').at(-1)] + '; charset=utf-8', 'cache-control': 'no-store' }).end(readFileSync(join(dir, name)));
  }).listen(4180, '127.0.0.1', () => console.log('Open http://localhost:4180 and press Ctrl+C here to stop.'));
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'build') {
  for (const image of ['agent', 'checker', 'proxy']) {
    const run = spawnSync('docker', ['build', '-t', images[image], '-f', `docker/${image}.Dockerfile`, 'docker'], { stdio: 'inherit' });
    if (run.status !== 0) fail(`could not build the ${image} image`);
  }
} else if (command === 'selftest') await selftest();
else if (command === 'approve') await approve(rest.find(a => a.startsWith('--by='))?.slice(5));
else if (command === 'check') {
  if (!rest[0] || !existsSync(rest[0])) fail('add a folder, for example: check ../bingo-app');
  const result = await check(resolve(rest[0]), randomUUID().slice(0, 8));
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.verdict === 'ACCEPTED' ? 0 : 1;
} else if (command === 'stability') await stability(rest[0]);
else if (command === 'approve-release') await approveRelease(rest[0], rest.find(a => a.startsWith('--by='))?.slice(5));
else if (command === 'release') await release(rest[0]);
else if (command === 'preview') preview(rest[0]);
else if (command === 'run') await run();
else fail('use one of: build, selftest, approve, run, check, stability, approve-release, release, preview');
