import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {verifyCoverage} from '../factory/src/verification/coverage.mjs';
import {experiment} from '../lab/keyboard.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const load=path=>JSON.parse(read(path));
const execute=path=>JSON.parse(execFileSync(process.execPath,[path],{
  cwd:new URL('../',import.meta.url),timeout:15000,windowsHide:true,encoding:'utf8',
}));

test('1.2 · без перевірок FR-002 / AC-002 підготовка зупиняється',()=>{
  const task=read('target/task.md'),fixtures=load('control/fixtures.json');
  assert.deepEqual(verifyCoverage(task,fixtures),{requirements:3,criteria:4,cases:6});
  assert.throws(()=>verifyCoverage(task,fixtures.filter(c=>c.criterion!=='AC-002')),/AC-002/);
});

test('1.1, 2.2, 2.4, 3.1, 3.2, 5.3, 7.1 · контрольні відмови збігаються із записом',()=>{
  const {checks,source}=execute('lab/decisions.mjs');
  assert.equal(source,load('evidence/run.json').publishedFactorySourceHash);
  assert.deepEqual(checks,load('evidence/decisions.json').checks);
  assert.equal(checks['3.2'].review,'BLOCKED');
  assert.equal(checks['3.2'].reviewCalls,0);
});

test('5.2 · успішне читання всередині, відмова зовні та відмова на запис',()=>{
  const result=execute('lab/isolation.mjs');
  assert.equal(result.files.read,'ERR_ACCESS_DENIED');
  assert.equal(result.files.write,'ERR_ACCESS_DENIED');
  assert.equal(result.network,'UNKNOWN');
  const record=load('evidence/container.json');
  assert.equal(record.network,'ENETUNREACH');
  assert.deepEqual(record.files,result.files);
});

test('4.7 · обидва Target без циклів і статичних залежностей від Control',()=>{
  execFileSync(process.execPath,['--experimental-vm-modules','--input-type=module','-e',`
    import {readFileSync} from 'node:fs';
    import assert from 'node:assert/strict';
    import {imports,checkCycles} from './factory/src/verification/imports.mjs';
    const read=name=>readFileSync('target/'+name+'.mjs','utf8');
    for(const mode of ['numeric','lexical']){
      const modules=new Map([['order.mjs',read(mode)],['worker.mjs',read('worker')],['model.mjs',read('model')]]);
      assert.equal(checkCycles(imports(modules)).knownCyclicEdges,0);
      modules.set('order.mjs',"import './worker.mjs'");
      assert.throws(()=>checkCycles(imports(modules)),/новий цикл/);
      modules.set('order.mjs',"import '../control/check.mjs'");
      assert.throws(()=>imports(modules),/не знайдено/);
    }
  `],{cwd:new URL('../',import.meta.url),timeout:15000,windowsHide:true});
});

test('4.5, 9.3 · той самий дефект проходить модульний тест і зупиняється на G4',async()=>{
  const result=await experiment();
  assert.deepEqual(result,load('evidence/keyboard.json'));
  const {results}=load('evidence/chrome.json');
  assert.deepEqual(results.map(r=>r.candidateHash),[result.baseline.candidateHash,result.enabled.candidateHash]);
  assert.deepEqual(results.map(r=>r.status),['PASSED','FAILED']);
});
