// R7 і межі продукту: евристична статична перевірка кандидата. CANDIDATE=<тека>.
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = resolve(process.env.CANDIDATE ?? 'target');
const problems = [];
const read = name => {
  const path = resolve(dir, name);
  if (!existsSync(path)) { problems.push(`${name}: файл відсутній`); return ''; }
  return readFileSync(path, 'utf8');
};
const files = { 'game.mjs': read('game.mjs'), 'app.js': read('app.js'), 'index.html': read('index.html') };

const forbidden = [/\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/, /\beval\s*\(/, /new\s+Function/, /localStorage/, /sessionStorage/, /\brequire\s*\(/, /\bimport\s*\(/, /['"]node:/];
for (const [name, text] of Object.entries(files)) {
  for (const pattern of forbidden) if (pattern.test(text)) problems.push(`${name}: заборонена конструкція ${pattern}`);
}
if (/(?:src|href)\s*=\s*["']https?:/i.test(files['index.html'])) problems.push('index.html: зовнішні ресурси заборонені');

// game.mjs без залежностей
if (/^\s*import\s/m.test(files['game.mjs'])) problems.push('game.mjs: імпорти заборонені');

// app.js імпортує лише ./game.mjs
const imports = [...files['app.js'].matchAll(/\bimport\b[^;]*?from\s*['"]([^'"]+)['"]/g)].map(match => match[1]);
if (!imports.includes('./game.mjs')) problems.push('R7 app.js не імпортує ./game.mjs');
for (const source of imports) if (source !== './game.mjs') problems.push(`R7 app.js імпортує ${source}`);

// R7: у app.js немає таблиці виграшних ліній
const lines = ['0,1,2', '3,4,5', '6,7,8', '0,3,6', '1,4,7', '2,5,8', '0,4,8', '2,4,6'];
for (const match of files['app.js'].matchAll(/\[\s*(\d)\s*,\s*(\d)\s*,\s*(\d)\s*\]/g)) {
  if (lines.includes(`${match[1]},${match[2]},${match[3]}`)) problems.push(`R7 app.js містить виграшну лінію [${match[1]},${match[2]},${match[3]}]`);
}

if (problems.length) {
  for (const problem of problems) console.error('✗', problem);
  process.exit(1);
}
console.log('межі: ок');
