// Статичні перевірки кандидата: межі, SHA, ID вимог, формальна перевірка сторінки.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RULES, SCREEN } from './cases.mjs';

export const FILES = ['index.html', 'snake.mjs'];
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

/** SHA від назв і вмісту файлів. Довжина відокремлює файли один від одного. */
export function filesDigest(files) {
  const hash = createHash('sha256');
  for (const name of Object.keys(files).sort()) hash.update(`${name}\0${files[name].length}\0`).update(files[name]);
  return hash.digest('hex');
}

/** Читає рівно два звичайні файли. Символічні посилання й теки не приймає. */
export function readCandidate(folder) {
  const entries = readdirSync(folder, { withFileTypes: true });
  const extra = entries.filter(entry => !FILES.includes(entry.name)).map(entry => entry.name);
  if (extra.length) return { problem: `зайве в теці кандидата: ${extra.join(', ')}` };
  const missing = FILES.filter(name => !entries.some(entry => entry.name === name && entry.isFile()));
  if (missing.length) return { problem: `немає звичайного файла: ${missing.join(', ')}` };
  return { files: Object.fromEntries(FILES.map(name => [name, readFileSync(join(folder, name))])) };
}

const idsIn = bytes => new Set(bytes.toString('utf8').match(/\bSNAKE-\d+\/\w+/g) ?? []);

export function idsProblem(files) {
  const unknown = FILES.flatMap(name => [...idsIn(files[name])]).filter(id => ![...RULES, SCREEN].includes(id));
  if (unknown.length) return `невідомі ID вимог: ${[...new Set(unknown)].join(', ')}`;
  const present = idsIn(files['snake.mjs']);
  const missing = RULES.filter(id => !present.has(id));
  return missing.length ? `у snake.mjs немає ID вимог: ${missing.join(', ')}` : null;
}

export function pageProblem(files) {
  const html = files['index.html'].toString('utf8');
  if (!idsIn(files['index.html']).has(SCREEN)) return `в index.html немає ID ${SCREEN}`;
  // Будь-яка адреса з протоколом або //host, навіть у коментарі: проста сувора перевірка без розбору HTML.
  if (/\b(?:https?|wss?|ftp):\/\//i.test(html) || /["'`=(]\/\/[\w[]/.test(html)) return 'в index.html є зовнішній URL';
  const scripts = [...html.replace(/<!--[^]*?-->/g, '').matchAll(/<script\b([^>]*)>([^]*?)<\/script\s*>/gi)]
    .filter(([, attributes]) => /\btype\s*=\s*["']?module\b/i.test(attributes))
    .map(([, , body]) => body.replace(/\/\*[^]*?\*\//g, ''));
  const imports = /(?:^|;)\s*import\b[^;]*?\bfrom\s*["']\.\/snake\.mjs["']/m;
  return scripts.some(body => imports.test(body)) ? null : 'index.html не імпортує ./snake.mjs у <script type="module">';
}
