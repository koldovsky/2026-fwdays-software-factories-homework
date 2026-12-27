// Збирає докази з runs/ у evidence/ для публікації.
// Домашня тека замінюється на ~. Якщо в будь-якому файлі трапиться текст прихованого кейсу,
// збірка зупиняється й нічого не залишає (4.2: holdout не потрапляє в публічні матеріали).
//   node collect-evidence.mjs
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const publicText = readFileSync('control/cases.public.json', 'utf8');
const secrets = new Set();
const walk = v => {
  if (typeof v === 'string') { if (v.length >= 6 && !publicText.includes(v)) secrets.add(v); }
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k !== 'expect') walk(x);
};
walk(JSON.parse(readFileSync('control/holdout.json', 'utf8')).map(({ id, ...rest }) => rest));

const out = 'evidence';
rmSync(out, { recursive: true, force: true });
cpSync('runs', out, { recursive: true, filter: src => !(src.endsWith('stderr.txt') && statSync(src).size === 0) });
const home = process.env.HOME;
const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => join(e.parentPath, e.name));
const leaks = [];
for (const file of files) {
  let text = readFileSync(file, 'utf8');
  if (home && text.includes(home)) { text = text.replaceAll(home, '~'); writeFileSync(file, text); }
  for (const s of secrets) if (text.includes(s) || text.includes(JSON.stringify(s).slice(1, -1))) leaks.push(`${file}: «${s.slice(0, 12)}…»`);
}
if (leaks.length) { rmSync(out, { recursive: true, force: true }); console.error('LEAK, evidence/ видалено:\n' + leaks.join('\n')); process.exit(1); }
console.log(`evidence/: ${files.length} файлів, перевірено ${secrets.size} рядків прихованих кейсів, витоків немає`);
if (!existsSync(join(out, 'log.jsonl'))) process.exitCode = 1;
