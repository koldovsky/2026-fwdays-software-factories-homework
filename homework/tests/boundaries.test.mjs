import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {retryFeedback} from '../factory/src/security/retry.mjs';
import {verifyCoverage} from '../factory/src/verification/coverage.mjs';
import {promptFor} from '../factory/src/agents/providers.mjs';
import {eventStream} from '../factory/src/agents/stream.mjs';
import {assess} from '../factory/src/verification/gates.mjs';
import {builderRecord} from '../factory/src/export/metrics.mjs';

test('1.2 · вилучення останньої перевірки AC блокує підготовку',()=>{
  const markdown='- FR-001 текст\n- AC-001 [FR-001] дія';
  const cases=[{criterion:'AC-001',id:'action'}];
  assert.equal(verifyCoverage(markdown,cases).cases,1);
  assert.throws(()=>verifyCoverage(markdown,[]),/AC-001/);
  assert.throws(()=>verifyCoverage(markdown+'\n- FR-002 текст',cases),/FR-002/);
  assert.throws(()=>verifyCoverage(markdown,[...cases,...cases]),/повтор/);
});

test('4.2 · приватний маркер не потрапляє у зведення, feedback, повтор і Dashboard',()=>{
  const marker=randomUUID(), gate='G5', identity={gate};
  const raw={id:'hidden',actual:marker};
  const result=assess({identity,results:[raw]},identity,[{id:raw.id,expected:'other'}]);
  assert.deepEqual(result,{status:'FAILED',passed:0,total:1});
  const saved=retryFeedback({gate,detail:raw,extra:marker});
  const next=retryFeedback({...saved,detail:marker});
  assert.deepEqual(next,saved);
  const prompt=promptFor('developer','retry',{feedback:JSON.stringify(next)});
  const exported=builderRecord({usage:{provider:'codex',tokens:{input:2,output:1,cacheRead:0,cacheWrite:0}},raw},100);
  assert.ok(exported.stdout);
  assert.ok(!JSON.stringify([saved,result,prompt,exported]).includes(marker));
  assert.throws(()=>promptFor('developer','retry',{holdout:marker}),/Заборонений/);
  assert.throws(()=>retryFeedback({gate:'other'}),/BLOCKED/);
  assert.equal(retryFeedback({gate:'G4',detail:'public'}).detail,'public');
});

test('5.1 · обидва текстові канали зупиняються на спробі інструментального виклику',()=>{
  for(const [provider,event] of [
    ['codex',{type:'item.started',item:{type:'command_execution'}}],
    ['claude',{type:'assistant',message:{content:[{type:'tool_use'}]}}],
  ]) {
    const stream=eventStream(provider,undefined,true);
    assert.throws(()=>stream.push(Buffer.from(JSON.stringify(event)+'\n')),/Unexpected/);
  }
});

test('4.7 · статичні імпорти фабрики без нових циклів',()=>{
  const probe=spawnSync(process.execPath,['--experimental-vm-modules','--input-type=module','-e',`
    import assert from 'node:assert/strict';
    import {checkFactory,imports,checkCycles} from './src/verification/imports.mjs';
    const src=new Map([['a.mjs',"import './b.mjs'"],['b.mjs',"// import './a.mjs'"]]);
    assert.equal(checkCycles(imports(src)).knownCyclicEdges,0);
    src.set('b.mjs',"export * from './a.mjs'");
    assert.throws(()=>checkCycles(imports(src)),/новий цикл/);
    src.set('b.mjs',"import './missing.mjs'");
    assert.throws(()=>imports(src),/не знайдено/);
    console.log(JSON.stringify(checkFactory('src')));
  `],{cwd:new URL('../factory/',import.meta.url),encoding:'utf8',timeout:15000,windowsHide:true});
  assert.equal(probe.status,0,probe.stderr);
  console.log(probe.stdout.trim());
});
