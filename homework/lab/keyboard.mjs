import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {casesForDemo} from '../control/check.mjs';
import {assess,sha256,json} from '../factory/src/verification/gates.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const seal=JSON.parse(read('control/seal.json'));
const order=read('target/numeric.mjs');
const model=read('target/model.mjs');
const worker=read('target/worker.mjs');
const identity=body=>sha256(json({'order.mjs':sha256(order),'model.mjs':sha256(body),'worker.mjs':sha256(worker)}));
assert.equal(identity(model),seal.pass);
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const {order:sort}=await load(order);

export function candidate(broken) {
  const target=broken?model.replace('function dispatch(action) {',
    "function dispatch(action) {\n    if (action === 'Space') return view();"):model;
  const hash=identity(target);
  assert.equal(hash!==seal.pass,broken);
  return {hash,model:target,order};
}

function unit(filesTab) {
  const tab=filesTab([90,1000,90].map((size,i)=>({name:'abc'[i],size,author:'lab'})),sort);
  for(const expected of ['acb','bac','abc']) assert.equal(tab.dispatch('click').names.join(''),expected);
  return 'PASSED';
}

// Експеримент існує окремо від команд приймання й не читає параметри запуску фабрики.
async function trial(subject,withG4) {
  const {filesTab}=await load(subject.model);
  const result={candidateHash:subject.hash,unit:unit(filesTab),g4:'NOT_RUN',decision:'WOULD_PASS'};
  if(!withG4) return result;
  const cases=casesForDemo();
  const results=cases.map(({id,input})=>{
    const tab=filesTab(input.files,sort);
    return {id,actual:[tab.view(),...input.actions.map(tab.dispatch)]};
  });
  const ref={candidateHash:subject.hash,controlHash:seal.control,gate:'G4',runId:'LAB-KEYBOARD'};
  const verdict=assess({identity:ref,results},ref,cases);
  assert.ok(['PASSED','FAILED'].includes(verdict.status));
  return {...result,g4:verdict.status,controlHash:ref.controlHash,passed:verdict.passed,total:verdict.total,
    failed:verdict.rows.filter(row=>!row.passed).map(row=>row.id),
    decision:verdict.status==='PASSED'?'WOULD_PASS':'REJECTED'};
}

export async function experiment(){
  const healthy=candidate(false), broken=candidate(true);
  const baseline=await trial(healthy,true);
  const enabled=await trial(broken,true);
  const disabled=await trial(broken,false);
  assert.equal(baseline.passed,6);
  assert.equal(enabled.passed,5);
  assert.deepEqual(enabled.failed,['keyboard']);
  assert.equal(enabled.candidateHash,disabled.candidateHash);
  assert.equal(enabled.decision,'REJECTED');
  assert.equal(disabled.decision,'WOULD_PASS');
  assert.equal(disabled.g4,'NOT_RUN');
  return {lab:'Space ignored',baseline,enabled,disabled};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  console.log(json(await experiment()).trimEnd());
}
