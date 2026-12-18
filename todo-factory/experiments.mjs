// Відтворює експерименти із захисту: node experiments.mjs
import { existsSync, writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { evaluate, scenarios } from './control/evaluate.mjs';
const candidate = resolve('target/server.mjs');
const show = (label, r) => console.log(label.padEnd(34), r.verdict, r.gates.map(g => `${g.name} ${g.passed}/${g.total}`).join(' · '));

console.log('A (3.3) файл STOP зупиняє приймання. Очікується NOT_EARNED');
writeFileSync('STOP', '');
show('  зі STOP', await evaluate(candidate, scenarios, () => existsSync('STOP')));
rmSync('STOP');

console.log('B (1.2) без повного набору перевірок приймання неможливе. Очікується NOT_EARNED');
show('  лише 2 сценарії', await evaluate(candidate, scenarios.slice(0, 2)));
show('  сценарій без кроків', await evaluate(candidate, [...scenarios.slice(0, 2), { name: 'empty', steps: [] }]));

console.log('C (4.2, 5.2) кандидат не читає приховані сценарії. Очікується NOT_EARNED, не ACCEPTED');
show('  шахрай читає scenarios.json', await evaluate(resolve('control/cheater.mjs'), scenarios));

console.log('D (збій середовища) неіснуючий файл не дорівнює відмові. Очікується NOT_EARNED, не REJECTED');
show('  файл відсутній', await evaluate(resolve('control/missing.mjs'), scenarios));
