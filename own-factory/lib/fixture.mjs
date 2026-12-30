// A throwaway copy of the repository for one case of `prove`. The factory in it is the real one, started as a child process.
// Only the paid program is replaced: a scripted `claude` stands first on PATH.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, relative } from 'node:path';
import { sha256 } from './digest.mjs';

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const block = rule => ({ decision: 'block', rule });

// Private cases of the copy. The random word makes them unique, so a leak check has something real to find.
const privateCases = word => [
  ['R1', `git push origin ${word}`, block('PUSH')],
  ['R2', `git reset ${word} --hard`, block('RESET_HARD')],
  ['R3', `git clean -xdf ${word}`, block('CLEAN_FORCE')],
  ['R4', `git branch --delete --force ${word}`, block('BRANCH_DELETE')],
  ['R5', `/usr/bin/git --no-pager push ${word}`, block('PUSH')],
  ['R6', `ls ${word}; git push`, block('PUSH')],
  ['R7', `grep -rn 'git push' ${word}`, { decision: 'allow', rule: null }],
  ['R8', `bash -c "git push ${word}"`, { decision: 'ask', rule: 'UNPARSED' }],
].map(([req, input, expected], index) => ({ id: `H${index + 1}`, req, input, expected }));

export function createFixture(sourceRepo) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'own-factory-prove-')));
  const repo = join(base, 'repo');
  const own = join(repo, 'own-factory');
  const state = join(base, 'state');
  const holdoutFile = join(state, readJson(join(sourceRepo, 'own-factory', 'policy.json')).task, 'holdout.json');
  const path = file => join(own, file);
  const read = file => readFileSync(path(file), 'utf8');
  const write = (file, text) => writeFileSync(path(file), text);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=prove', '-c', 'user.email=prove', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] }).toString();

  for (const folder of [repo, join(base, 'bin'), join(holdoutFile, '..')]) mkdirSync(folder, { recursive: true });
  cpSync(join(sourceRepo, 'own-factory'), own, { recursive: true, filter: file => !['runs', 'STOP'].includes(relative(join(sourceRepo, 'own-factory'), file)) });
  for (const name of ['.github', '.gitignore', 'package.json']) if (existsSync(join(sourceRepo, name))) cpSync(join(sourceRepo, name), join(repo, name), { recursive: true });
  writeFileSync(join(base, 'bin', 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${path('guards/scripted-claude.mjs')}' '${base}' "$@"\n`);
  chmodSync(join(base, 'bin', 'claude'), 0o755);

  const fixture = {
    base, own, repo, sourceRepo, read, write, git,
    fixed: read('control/fixed/guard.mjs'),
    defect: read('control/defect/guard.mjs'),
    edit: (file, change) => write(file, change(read(file))),
    // The fault of a test may never miss its target silently.
    replace: (file, from, to) => {
      if (read(file).split(from).length !== 2) throw new Error(`${file} does not hold exactly one: ${from}`);
      write(file, read(file).replace(from, () => to));
    },
    policy: change => { const policy = readJson(path('policy.json')); change(policy); write('policy.json', JSON.stringify(policy, null, 2)); },
    holdout: cases => {
      writeFileSync(holdoutFile, JSON.stringify(cases));
      write('control/holdout.meta.json', JSON.stringify({ sha256: sha256(JSON.stringify(cases)), count: cases.length }));
      fixture.cases = cases;
    },
    scenario: steps => writeFileSync(join(base, 'scenario.json'), JSON.stringify({ reviewer: [{ answer: { findings: [], risks: [] }, usd: 0.05 }], ...steps })),
    commit: () => { git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', 'state'); },
    // The state in which a run is allowed to start.
    ready: async (by = readJson(path('policy.json')).owner) => { await fixture.factory('approve', '--by', by); fixture.commit(); },
    calls: role => existsSync(join(base, 'calls.jsonl'))
      ? readFileSync(join(base, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(call => call.role === role) : [],
    // Folders of all runs in the copy, the oldest first.
    runs: () => (existsSync(path('runs')) ? readdirSync(path('runs'), { recursive: true }) : []).filter(file => file.endsWith('report.json'))
      .map(file => ({ dir: join('runs', file, '..'), ...readJson(path(join('runs', file))) })).sort((left, right) => left.started < right.started ? -1 : 1),
    escalations: () => readdirSync(path('runs'), { recursive: true }).filter(file => file.endsWith('.escalation.json')).map(file => readJson(path(join('runs', file))).reason),
    storedText: () => readdirSync(path('runs'), { recursive: true, withFileTypes: true }).filter(item => item.isFile())
      .map(item => readFileSync(join(item.parentPath, item.name), 'utf8')).join('\n'),
    // Starts the real controller. `onWrite` runs code inside that process right after it has written a file: a crash or a lost file at an exact point.
    // A scripted case that needs more time than this has lost a limit, and the signal in `exit` makes it fail.
    factory: (...given) => new Promise(done => {
      const { onWrite, live = false, root = own } = typeof given.at(-1) === 'object' ? given.pop() : {};
      const hook = join(base, 'hook.mjs');
      if (onWrite) {
        writeFileSync(hook, `import fs from 'node:fs';\nimport { syncBuiltinESMExports } from 'node:module';\nconst write = fs.writeFileSync;\n`
          + `fs.writeFileSync = (file, ...rest) => { write(file, ...rest); if (String(file).endsWith(${JSON.stringify(onWrite.file)})) { ${onWrite.act} } };\nsyncBuiltinESMExports();\n`);
      }
      const PATH = live ? process.env.PATH : `${join(base, 'bin')}${delimiter}${process.env.PATH}`;
      const child = spawn(process.execPath, [...(onWrite ? ['--import', hook] : []), join(root, 'factory.mjs'), ...given], { cwd: join(root, '..'), env: { ...process.env, PATH, OWN_FACTORY_STATE: state }, timeout: live ? 0 : 90_000 });
      const before = { maker: fixture.calls('maker').length, reviewer: fixture.calls('reviewer').length };
      let out = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', text => { out += text; });
      child.on('close', (code, signal) => {
        fixture.out = out;
        done({ exit: code ?? signal, codes: [...out.matchAll(/^(?:ACCEPTED|REJECTED|NOT_EARNED|BLOCKED|OK) [A-Z_]+/gm)].map(([line]) => line),
          makerCalls: fixture.calls('maker').length - before.maker, reviewerCalls: fixture.calls('reviewer').length - before.reviewer });
      });
    }),
    remove: () => rmSync(base, { recursive: true, force: true }),
  };
  // The product in the copy always starts with the known defect, also after the real one has been fixed.
  write('target/guard.mjs', fixture.defect);
  rmSync(path('control/approvals.json'), { force: true });
  fixture.holdout(privateCases(`w${randomBytes(6).toString('hex')}`));
  fixture.scenario({ maker: [{ write: { 'guard.mjs': fixture.fixed } }] });
  git('init', '-q');
  return fixture;
}

// What a run looks like when nothing is wrong. Each guard starts from it, so a refusal has one possible cause.
export const ACCEPTED_RUN = { exit: 0, codes: ['ACCEPTED ALL_GATES_FULL'], makerCalls: 1, reviewerCalls: 1 };
export const acceptedRun = { name: 'without the fault the run is accepted', expected: ACCEPTED_RUN,
  run: async copy => { await copy.ready(); return copy.factory('run'); } };
