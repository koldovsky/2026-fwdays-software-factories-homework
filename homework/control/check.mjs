import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, lstatSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual as same } from 'node:util';
import { assess, ensure, json, sha256 } from '../factory/src/verification/gates.mjs';
import { suite } from '../factory/src/runs/live-checks.mjs';
import { frames } from '../factory/src/projects/aichat/files-cases.mjs';
import { verifyCoverage } from '../factory/src/verification/coverage.mjs';

const root = resolve(import.meta.dirname,'..');
const read = p => readFileSync(join(root,p));
const load = p => JSON.parse(read(p));
const variants = {fail:'lexical',pass:'numeric'};
export const digest = paths => sha256(json(Object.fromEntries(paths.map(p=>[p,sha256(read(p))]))));

export function casesForDemo() {
  const scenarios = suite({
    'fixtures/public.json':load('control/fixtures.json'),
    'references/public.json':load('control/expected.json')
  },'public');
  verifyCoverage(read('target/task.md').toString(),scenarios);
  ensure(scenarios.length === 6 && new Set(scenarios.map(c=>c.id)).size === 6,
    'Неповний набір сценаріїв.');
  for (const c of scenarios) {
    ensure(same(c.expected,frames(c.input)), 'Змінено еталон ' + c.id);
  }
  return scenarios;
}

// В окремій теці лише три перевірені модулі. Вхід не містить ID, еталонів чи запису Run.
function observe(sources, inputs) {
  const parent = resolve(tmpdir());
  const dir = mkdtempSync(join(parent,'files-demo-'));
  try {
    for (const [name,bytes] of Object.entries(sources)) writeFileSync(join(dir,name),bytes,{flag:'wx'});
    const child = spawnSync(process.execPath,[
      '--permission','--allow-fs-read=' + dir,'--no-addons','worker.mjs'
    ],{
      cwd:dir, shell:false, windowsHide:true, timeout:5000, maxBuffer:256*1024,
      env:Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(systemroot|windir)$/i.test(k))),
      encoding:'utf8',input:JSON.stringify(inputs)
    });
    ensure(!child.error && child.status===0,'Не вдалося виконати Target. Перевірте Node.js 22.13+ та ліміт 5 с.');
    const rows = JSON.parse(child.stdout);
    ensure(Array.isArray(rows) && rows.length===inputs.length && rows.every((row,k)=>
      Array.isArray(row) && row.length===inputs[k].actions.length+1),'Неповна відповідь Target.');
    return rows;
  } finally {
    ensure(dirname(dir)===parent && lstatSync(dir).isDirectory(),'Змінився тимчасовий шлях.');
    rmSync(dir,{recursive:true,maxRetries:3});
  }
}

export function evaluate(mode) {
  ensure(Object.hasOwn(variants,mode),'Невідома версія.');
  const seal=load('control/seal.json');
  const controlHash=digest(['control/fixtures.json','control/expected.json','control/check.mjs',
    'target/task.md','factory/src/verification/coverage.mjs','factory/src/security/retry.mjs',
    'factory/src/runs/live-checks.mjs','factory/src/verification/gates.mjs','factory/src/projects/aichat/files-cases.mjs']);
  ensure(controlHash===seal.control,'Змінено Control. Зупинено до запуску Target.');
  const sources={'order.mjs':read('target/'+variants[mode]+'.mjs'),
    'model.mjs':read('target/model.mjs'),'worker.mjs':read('target/worker.mjs')};
  const candidateHash=sha256(json(Object.fromEntries(Object.entries(sources).map(([k,v])=>[k,sha256(v)]))));
  ensure(candidateHash===seal[mode],'Змінено Target.');
  const cases=casesForDemo();
  const identity={gate:'G4',controlHash,candidateHash,runId:'demo-'+mode};
  const output=observe(sources,cases.map(c=>c.input));
  const results=output.map((actual,index)=>({id:cases[index].id,actual}));
  const verdict=assess({identity,results},identity,cases);
  ensure(['PASSED','FAILED'].includes(verdict.status),'Бракує доказів G4.');
  return {identity,verdict,results,cases};
}

// Порівняння з історичним записом відбувається після незалежної оцінки живого результату.
export function confirm(mode,{identity,verdict,results,cases}) {
  const seal=load('control/seal.json');
  const label=mode==='fail'?'negative':'candidate';
  const run=load('evidence/run.json');
  const file=read('evidence/'+label+'.json');
  const original=JSON.parse(file);
  ensure(sha256(read('evidence/run.json'))===seal.run && sha256(file)===run.reportHashes[label]
    && original.controlHash===run.control.sha256 && original.candidateHash===run[label],
    'Звіт не відповідає зафіксованому RUN-002.');
  ensure(identity.controlHash===seal.control && identity.candidateHash===seal[mode] &&
    same(results,original.results) && verdict.status===original.status &&
    verdict.passed===original.passed && verdict.total===original.total,
    'Результат відрізняється від спостережень RUN-002.');
  const row=verdict.rows.find(r=>r.id==='bytes');
  const files=cases.find(c=>c.id==='bytes').input.files;
  const sizes=frame=>frame.names.map(name=>files.find(file=>file.name===name).size);
  const expected=sizes(row.expected[1]), actual=sizes(row.actual[1]);
  const accepted=verdict.status==='PASSED';
  ensure(same(expected,[90,90,1000]) && (mode==='fail'
    ? !accepted && !row.passed && verdict.passed===2 && same(actual,[1000,90,90])
    : accepted && row.passed && verdict.passed===6 && same(actual,expected)),
  'Не підтверджено потрібне рішення за AC-002.');
  return {decision:accepted?'ACCEPTED':'REJECTED',expected,actual,original:original.candidateHash};
}
