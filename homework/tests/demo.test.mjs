import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { confirm, evaluate } from '../control/check.mjs';
import { assess, sha256 } from '../factory/src/verification/gates.mjs';
import { order } from '../target/numeric.mjs';

const read = path => readFileSync(new URL('../'+path,import.meta.url));
const accepted = evaluate('pass');
const rejected = evaluate('fail');

test('G4 перевіряє різні версії за тим самим набором правил', () => {
  assert.deepEqual(accepted.cases,rejected.cases);
  assert.equal(accepted.identity.controlHash,rejected.identity.controlHash);
  assert.notEqual(accepted.identity.candidateHash,rejected.identity.candidateHash);
  assert.throws(()=>evaluate('unknown'),/Невідома версія/);
});

test('Контрольний дефект відхилено саме через помилки порядку', () => {
  const result = confirm('fail',rejected);
  assert.equal(result.decision,'REJECTED');
  assert.deepEqual(result.actual,[1000,90,90]);
  assert.deepEqual(rejected.verdict.rows.filter(r=>!r.passed).map(r=>r.id),
    ['keyboard','bytes','qa-open','filters']);
});

test('Прийнята версія відтворює всі стани запису Chromium', () => {
  const result = confirm('pass',accepted);
  assert.equal(result.decision,'ACCEPTED');
  assert.equal(accepted.verdict.passed,6);
  assert.deepEqual(result.actual,[90,90,1000]);
  assert.deepEqual(accepted.results.find(r=>r.id==='bytes').actual.map(f=>f.names.map(n=>n[0]).join('')),
    ['abc','acb','bac','abc']);
});

test('Рівні розміри зберігають порядок в обох напрямках, вхід незмінний', () => {
  const rows = Object.freeze([8,0,101,8,0].map((size,id)=>({id,attachment:{size}})));
  assert.deepEqual(order(rows,1).map(r=>r.id),[1,4,0,3,2]);
  assert.deepEqual(order(rows,2).map(r=>r.id),[2,0,3,1,4]);
  assert.deepEqual(order(rows,0).map(r=>r.id),[0,1,2,3,4]);
});

test('Пропуск, повтор, підміна версії та відсутній звіт не доводять рішення', () => {
  const {identity,results,cases} = accepted;
  for (const report of [null,{identity,results:results.slice(1)},
    {identity,results:[results[1],...results.slice(1)]},
    {identity:rejected.identity,results}]) {
    assert.equal(assess(report,identity,cases).status,'NOT_EARNED');
  }
});

test('Підсумкового рахунку недостатньо для підтвердження історичних спостережень', () => {
  const drift = structuredClone(rejected);
  drift.results[0].actual[0].query='drift';
  assert.throws(()=>confirm('fail',drift),/відрізняється/);
});

test('Контрольні суми відкритого коду збігаються з маніфестом', () => {
  const file = read('evidence/factory-files.json');
  assert.equal(sha256(file),JSON.parse(read('evidence/run.json')).publishedFactorySourceHash);
  for (const [path,hash] of Object.entries(JSON.parse(file))) {
    assert.match(path,/^factory\/[\w./-]+$/);
    assert.ok(!path.includes('..'));
    assert.equal(sha256(read(path)),hash,path);
  }
});
