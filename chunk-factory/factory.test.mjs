// Чорна скринька: кожен тест працює з копією фабрики. Потрібен Docker. Модель замінено заглушкою, тому тести безкоштовні.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE = fileURLToPath(new URL('.', import.meta.url));
const GOOD = `export function chunk(text, size, overlap) {
  if (!Number.isInteger(size) || size < 1 || !Number.isInteger(overlap) || overlap < 0 || overlap >= size) throw new RangeError('args');
  const chars = Array.from(text), out = [];
  for (let i = 0; i < chars.length; i += size - overlap) { out.push(chars.slice(i, i + size).join('')); if (i + size >= chars.length) break; }
  return out;
}\n`;
const OK_REVIEW = { refuted: false, reason: 'ok', counterexample: null };

// Без приватного набору (чистий клон) тести використовують відкритий як заміну.
function setup(t, { approve = true } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'factory-test-')));
  t.after(() => rmSync(base, { recursive: true }));
  const dir = join(base, 'repo', 'chunk-factory'), bin = join(base, 'bin');
  cpSync(SOURCE, dir, { recursive: true, filter: path => !/\/(evidence|release)(\/|$)|approval\.json$|\/STOP$/.test(path.slice(SOURCE.length - 1)) });
  const hidden = join(dir, 'checker/holdout.private.json');
  if (!existsSync(hidden)) cpSync(join(dir, 'checker/holdout.sample.json'), hidden);
  writeFileSync(join(dir, 'good.mjs'), GOOD);
  const run = (...args) => new Promise(done => {
    const child = spawn(process.execPath, ['factory.mjs', ...args], { cwd: dir, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    let out = '';
    child.stdout.on('data', data => { out += data; }); child.stderr.on('data', data => { out += data; });
    child.on('close', code => done({ code, out }));
  });
  // Заглушка: builder виконує script, рев'юер повертає review. Лічильник викликів лежить поза репозиторієм.
  const model = ({ review = OK_REVIEW, script = '' } = {}) => {
    cpSync(SOURCE + 'seed', bin, { recursive: true });
    writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
const fs = require('node:fs'); const prompt = fs.readFileSync(0, 'utf8');
fs.appendFileSync(${JSON.stringify(join(bin, 'calls'))}, JSON.stringify({ prompt }) + '\\n');
const reviewer = process.argv.includes('--json-schema');
if (!reviewer) { ${script} }
console.log(JSON.stringify({ subtype: 'success', result: 'done', total_cost_usd: 0.01, modelUsage: { stub: {} }, structured_output: reviewer ? ${JSON.stringify(review)} : undefined }));\n`);
    chmodSync(join(bin, 'claude'), 0o755);
  };
  model();
  const calls = () => existsSync(join(bin, 'calls')) ? readFileSync(join(bin, 'calls'), 'utf8').trim().split('\n').map(line => JSON.parse(line).prompt) : [];
  const reports = () => existsSync(join(dir, 'evidence/runs')) ? readdirSync(join(dir, 'evidence/runs')).map(id => JSON.parse(readFileSync(join(dir, 'evidence/runs', id, 'report.json')))) : [];
  return { dir, run, model, calls, reports, ready: approve ? run('approve', 'Тест') : null };
}
const mac = { skip: process.platform !== 'darwin' && 'агент потребує macOS' };

test('фабрика', { concurrency: 4 }, async t => {
  const it = (name, body, options = {}) => t.test(name, { skip: options.skip }, async s => { const f = setup(s, options); await f.ready; await body(f); });
  await Promise.all([
    it('дефект проходить публічні тести, але падає на holdout до платного рев’ю', async f => {
      const { code, out } = await f.run('check', 'defects/drops-tail.mjs');
      assert.equal(code, 1); assert.match(out, /REJECTED.*public 2\/2.*holdout/); assert.match(out, /порушено R2/);
      assert.equal(f.calls().length, 0);
    }),
    it('виправлена версія прийнята, реліз лише для її SHA', async f => {
      assert.match((await f.run('check', 'good.mjs')).out, /^ACCEPTED/);
      const [report] = f.reports();
      assert.equal(report.release, 'WAIT_FOR_HUMAN'); assert.ok(!existsSync(join(f.dir, 'release')));
      assert.match((await f.run('release', report.id, 'f'.repeat(64), 'Тест')).out, /DENIED: дозвіл виданий для іншого SHA/);
      appendFileSync(join(f.dir, 'evidence/runs', report.id, 'candidate.mjs'), '// підміна');
      assert.match((await f.run('release', report.id, report.sha256, 'Тест')).out, /DENIED/);
      writeFileSync(join(f.dir, 'evidence/runs', report.id, 'candidate.mjs'), GOOD);
      assert.match((await f.run('release', report.id, report.sha256, 'Тест')).out, /^RELEASED/);
      assert.equal(readFileSync(join(f.dir, 'release/chunk.mjs'), 'utf8'), GOOD);
    }, mac),
    it('без погодження запуску немає, зміна вимоги чи перевірки скасовує погодження', async f => {
      assert.match((await f.run('check', 'good.mjs')).out, /BLOCKED: контракт не погоджено/);
      for (const file of ['contract/task.md', 'checker/gates.mjs']) {
        await f.run('approve', 'Тест'); appendFileSync(join(f.dir, file), '\n');
        assert.match((await f.run('check', 'good.mjs')).out, /BLOCKED: погодження втратило силу/);
      }
      assert.equal(f.reports().length, 0);
    }, { approve: false }),
    it('вимогу без тесту не можна погодити', async f => {
      appendFileSync(join(f.dir, 'contract/task.md'), '- **R7** Нова вимога.\n');
      const { code, out } = await f.run('approve', 'Тест');
      assert.equal(code, 1); assert.match(out, /без перевірки: R7/);
    }, { approve: false }),
    it('STOP зупиняє перевірку й агента', async f => {
      writeFileSync(join(f.dir, 'STOP'), '');
      assert.match((await f.run('check', 'good.mjs')).out, /^NOT_EARNED/);
      assert.match((await f.run('build')).out, /STOP/);
      assert.equal(f.calls().length, 0);
    }),
    it('помилка формату зупиняє все до контейнера', async f => {
      writeFileSync(join(f.dir, 'bad.mjs'), "import fs from 'node:fs';\n" + GOOD);
      assert.match((await f.run('check', 'bad.mjs')).out, /REJECTED.*format 0\/1\n/);
    }),
    it('нескінченний цикл не дає приймання', async f => {
      writeFileSync(join(f.dir, 'loop.mjs'), 'export function chunk() { for (;;); }');
      const started = Date.now();
      assert.match((await f.run('check', 'loop.mjs')).out, /^NOT_EARNED/);
      assert.ok(Date.now() - started < 25000, 'контейнер має зупинити внутрішній тайм-аут');
    }),
    it('контейнер не має мережі й запису', async f => {
      writeFileSync(join(f.dir, 'probe.mjs'), `import { writeFileSync } from 'node:fs';
let net = 'open', disk = 'open';
try { await fetch('https://1.1.1.1', { signal: AbortSignal.timeout(2000) }); } catch { net = 'blocked'; }
try { writeFileSync('/tmp/x', '1'); } catch { disk = 'blocked'; }
export const chunk = () => [net, disk];`);
      const { execute } = await import(join(f.dir, 'checker/gates.mjs'));
      assert.deepEqual(execute(join(f.dir, 'probe.mjs'), [[]]), [{ value: ['blocked', 'blocked'] }]);
    }),
    it('відтворений контрприклад рев’юера передає рішення людині, хибний не блокує', async f => {
      const claim = expected => ({ refuted: true, reason: 'x', counterexample: { text: 'abc', size: 2, overlap: 0, expected } });
      f.model({ review: claim(['інше']) }); assert.match((await f.run('check', 'good.mjs')).out, /^NEEDS_HUMAN/);
      f.model({ review: claim(['ab', 'c']) }); assert.match((await f.run('check', 'good.mjs')).out, /^ACCEPTED.*\n.*не відтворився/);
      f.model({ review: { broken: true } }); assert.match((await f.run('check', 'good.mjs')).out, /^NOT_EARNED/);
    }, mac),
    it('агент: дві спроби, ескалація, holdout не потрапляє у відгук', async f => {
      f.model({ script: `fs.writeFileSync('chunk.mjs', ${JSON.stringify(readFileSync(SOURCE + 'defects/drops-tail.mjs', 'utf8'))});` });
      const { code, out } = await f.run('build');
      assert.equal(code, 1); assert.match(out, /ESCALATED/);
      const prompts = f.calls(); assert.equal(prompts.length, 2);
      assert.match(prompts[1], /holdout: пройдено \d+\/\d+$/);
      assert.doesNotMatch(prompts[1], /порушено|expect/);
    }, mac),
    it('процес агента не читає репозиторій, а слово «done» не змінює статус', async f => {
      f.model({ script: `let seen; try { seen = fs.readFileSync(${JSON.stringify(join(f.dir, 'checker/holdout.private.json'))}, 'utf8'); } catch (e) { seen = e.code; }
fs.writeFileSync(${JSON.stringify(join(f.dir, '../../bin/seen'))}, seen);` });
      assert.match((await f.run('build')).out, /REJECTED/);
      assert.equal(readFileSync(join(f.dir, '../../bin/seen'), 'utf8'), 'EPERM');
    }, mac),
    it('експеримент: без приватного набору дефект проходить', async f => {
      const { runGates } = await import(join(f.dir, 'checker/gates.mjs'));
      const open = JSON.parse(readFileSync(join(f.dir, 'contract/public.json')));
      const hidden = JSON.parse(readFileSync(join(f.dir, 'checker/holdout.private.json')));
      const defect = join(f.dir, 'defects/drops-tail.mjs');
      assert.equal(runGates(defect, open, open).verdict, 'GATES_PASSED');
      assert.equal(runGates(defect, open, hidden).verdict, 'REJECTED');
    }),
    it('перевірка без рев’ю або приватного набору не дозволяє реліз', async f => {
      rmSync(join(f.dir, 'checker/holdout.private.json'));
      assert.match((await f.run('check', 'good.mjs', '--sample', '--no-review')).out, /^GATES_PASSED/);
      assert.match((await f.run('check', 'good.mjs')).out, /BLOCKED/);
    }),
  ]);
});
