import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const dir = resolve(import.meta.dirname,'..');
const load = name => import(pathToFileURL(join(dir,'factory/src',name+'.mjs')));
const read = name => readFileSync(join(dir,name));
const data = name => JSON.parse(read(name));
const {sha256} = await load('verification/gates');
const {checkTask} = await load('projects/aichat/planning');
const {promptFor} = await load('agents/providers');
const {projectReply} = await load('agents/planning');
const {parseProposal} = await load('projects/aichat/candidate');
const {scope,policy,runPipeline} = await load('verification/pipeline');
const {applyReview} = await load('tasks/review');
const {classify, loadPolicy} = await load('security/policy');
const {summarize} = await load('export/metrics');
const run = data('evidence/run.json');
assert.equal(sha256(read('evidence/run.json')),data('control/seal.json').run);
const manifest = read('evidence/factory-files.json');
assert.equal(sha256(manifest),run.publishedFactorySourceHash);
for (const [path,digest] of Object.entries(JSON.parse(manifest))) assert.equal(sha256(read(path)),digest);
const out = {source:run.publishedFactorySourceHash, node:process.version, checks:{}};
const record = (id,result) => {out.checks[id]=result;};

// Синтетичні дані. Виклики приймання працюють тільки над об’єктами у пам’яті.
const markdown='AiChat main @ '+run.base+'.';
const doc={markdown, approved:true, sha256:sha256(markdown)};
const passDoc = requirements=>checkTask({revision:6,status:'PLANNING',synthetic:false,
  documents:{requirements}},6,'architect',run.base);
passDoc(doc);
assert.throws(()=>passDoc({...doc,markdown:markdown+' edited'}),/погодження/);
record('1.1','approved content accepted, edited content with the same approval rejected');
const p=loadPolicy();
const profiles=['text','migration'].map(action=>classify(p,action));
assert.deepEqual(profiles.map(x=>x.humanBefore),[false,true]);
record('1.3',profiles);
assert.ok(promptFor('developer','test',{source:'test'}));
assert.throws(()=>promptFor('developer','test',{source:'x'.repeat(65536)}),/ліміт/);
record('2.2','oversized context rejected');
assert.ok(promptFor('reviewer','test',{diff:'diff',results:'summary'}));
assert.throws(()=>promptFor('reviewer','test',{feedback:'maker opinion'}),/Заборонений/);
record('2.4','separate feedback channel denied to reviewer');
assert.equal(projectReply({status:'done'}),null);
assert.equal(projectReply({status:'COMPLETED',document:'Текст',approve:true}),null);
assert.throws(()=>parseProposal('done'),/JSON/);
record('3.1','done and self-approval refused');

const graph=policy('feature');
async function trial(format){
  const calls=[];
  const handlers=Object.fromEntries(graph.checks.map(({id,command})=>[command,()=>{
    calls.push(id);
    if (id==='G1') parseProposal(format);
    return {status:'PASSED'};
  }]));
  const report=await runPipeline(graph,{runId:'synthetic'},handlers);
  return {calls,status:report.status,review:report.gates.G7.status};
}
assert.equal((await trial('{"component":"a","test":"b"}')).review,'PASSED');
const bad=await trial('done');
assert.deepEqual(bad,{calls:['G0','G1'],status:'BLOCKED',review:'BLOCKED'});
record('3.2',{...bad,reviewCalls:bad.calls.filter(c=>c==='G7').length});
assert.throws(()=>promptFor('developer','test',{holdout:'synthetic'}),/Заборонений/);
record('4.2','holdout channel denied by promptFor, no OS-level probe');
const digest='a'.repeat(64);
const state={status:'ACCEPTANCE_REVIEW',revision:12,g8:'PENDING',lastRunId:run.runId,
  candidateHash:run.candidate,control:run.control};
const binding={mode:'aichat-files',runId:run.runId,attempt:1,candidateHash:run.candidate,
  controlHash:run.control.sha256,baseSha:run.base,runHash:run.runHash,patchHash:run.patchHash,
  evidenceHash:run.evidenceHash,proofHash:run.proofHash,policyHash:digest};
const vote=candidateHash=>applyReview({...state,candidateHash},'ACCEPT_RESULT',{
  binding,files:{'approvals/result-v13.json':digest}});
assert.equal(vote(run.candidate).state.g8,'APPROVED');
assert.throws(()=>vote(run.negative),/Невідповідність G8/);
record('5.3','same binding refused for negative candidate, state simulation only');
const only={'FilesTab.tsx':'edited'};
const inspect=files=>scope({},files,Object.keys(files),'feature');
assert.equal(inspect(only).status,'PASSED');
const protectedFiles=['.github/workflows/ci.yml','.husky/pre-commit','package.json','pnpm-lock.yaml'];
for(const file of protectedFiles) {
  const mixed=inspect({...only,[file]:'edited'});
  assert.deepEqual([mixed.status,mixed.risk,mixed.human],['BLOCKED','HIGH',true]);
}
record('5.4 / 7.1',{blocked:protectedFiles, risk:'HIGH', human:true});
const costs=[1,2].map(attempt=>({taskId:'demo',runId:'demo',attempt,
  usage:{id:'call'+attempt,role:'Developer',reportedUsd:attempt}}));
const per=ids=>summarize(costs,ids).totals.reportedUsd.perAcceptedTask;
assert.equal(per(['demo']),3);
assert.equal(per([]),null);
assert.throws(()=>summarize([...costs,{...costs[0],attempt:3}],['demo']),/Суперечливі/);
record('6.3',{syntheticTotalPerOneAccepted:per(['demo']),perZeroAccepted:per([]),conflictingDuplicate:'rejected'});
console.log(JSON.stringify(out,null,2));
