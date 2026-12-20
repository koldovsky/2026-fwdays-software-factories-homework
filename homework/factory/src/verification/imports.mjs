import {readFileSync, readdirSync} from 'node:fs';
import {join, posix} from 'node:path';
import * as vm from 'node:vm';
import {ensure} from './gates.mjs';

// Винятки стосуються лише наявних ребер у Control v2. Нове ребро
// між тими самими модулями також потребує перегляду.
const control = 'verification/control.mjs';
const file = name => 'projects/aichat/'+name+'.mjs';
const baseline = file('baseline'), files = file('files-control');
const hybrid = file('hybrid'), regression = file('regression');
const known = new Map([
  [control,[files,hybrid,baseline]], [baseline,[control]], [files,[baseline]],
  [hybrid,[baseline,files,regression]], [regression,[baseline]],
]);

// Розбираємо модулі без зв'язування та виконання їхнього коду.
export function imports(sources) {
  ensure(vm.SourceTextModule, 'Потрібен --experimental-vm-modules.');
  const graph = new Map();
  for(const [path,source] of sources) {
    const module = new vm.SourceTextModule(source,{identifier:path});
    const deps = module.moduleRequests?.map(r=>r.specifier) ?? module.dependencySpecifiers;
    const local = [];
    for(const spec of deps) {
      if (!spec.startsWith('.')) {
        ensure(!/^(?:file:|[/\\]|[a-z]:)/i.test(spec) || spec.startsWith('node:'),'BLOCKED · шлях поза деревом');
        continue;
      }
      ensure(!/[\\%?#]/.test(spec),'BLOCKED · нестандартний шлях імпорту');
      const next = posix.join(posix.dirname(path),spec);
      ensure(sources.has(next),'BLOCKED · не знайдено '+path+' → '+next);
      local.push(next);
    }
    graph.set(path,local);
  }
  return graph;
}

export function checkCycles(graph) {
  function reaches(from,to,seen) {
    if(from===to) return true;
    if(seen.has(from)) return false;
    seen.add(from);
    return graph.get(from).some(next=>reaches(next,to,seen));
  }
  let existing=0;
  for(const [from,deps] of graph) {
    for(const to of deps) {
      if(!reaches(to,from,new Set())) continue;
      ensure(known.get(from)?.includes(to),'BLOCKED · новий цикл імпортів через '+from+' → '+to);
      existing++;
    }
  }
  return {modules:graph.size, knownCyclicEdges:existing, newCyclicEdges:0};
}

export function checkFactory(root) {
  const sources = new Map();
  for(const path of readdirSync(root,{recursive:true}).sort()) {
    if(path.endsWith('.mjs')) sources.set(path.replaceAll('\\','/'),readFileSync(join(root,path),'utf8'));
  }
  ensure(sources.has(control) && sources.has(baseline),'BLOCKED · неповне дерево фабрики');
  return checkCycles(imports(sources));
}
