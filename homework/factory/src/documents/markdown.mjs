import { readFileSync } from 'node:fs';
import { search } from './example.mjs';

const templates = Object.fromEntries(['requirements', 'plan', 'decisions'].map(kind =>
  [kind, readFileSync(new URL(`./templates/${kind}.md`, import.meta.url), 'utf8')]));

export function render(kind, fields) {
  return templates[kind].replace(/{{(\w+)}}/g, (_, name) => {
    if (fields[name] == null) throw new Error(`Не задано поле шаблону ${name}.`);
    return String(fields[name]);
  });
}

/** Навчальний адаптер бере рівно одне джерело або читає робочу копію. */
export function draft(kind, options, state, read) {
  if (options.example !== undefined) {
    if (options.example !== 'search' || options.content !== undefined) {
      throw new Error('Вкажіть одне джерело — --example search або --file документ.md.');
    }
    return render(kind, { ...search[kind], version: state.documentVersions.requirements });
  }
  return options.content ?? read(`${kind}.md`);
}

function sections(text) {
  const result = new Map();
  for (const part of text.split(/^##[ \t]+/m).slice(1)) {
    const [name, ...lines] = part.split(/\r?\n/);
    if (result.has(name.trim())) throw new Error(`Повтор розділу «${name.trim()}».`);
    result.set(name.trim(), lines.join('\n').trim());
  }
  return result;
}

function items(body, pattern, label) {
  const entries = new Map();
  for (const line of body.split(/\r?\n/).filter(s => s.trim())) {
    const match = pattern.exec(line.trim());
    if (!match) throw new Error(`Некоректний запис ${label} у рядку «${line}».`);
    if (entries.has(match[1])) throw new Error(`Повтор ідентифікатора ${match[1]}.`);
    entries.set(match[1], match[2]);
  }
  return entries;
}

/** Валідація структури Markdown і зв'язків FR → AC. Зміст оцінює людина. */
export function validateMarkdown(kind, text, state) {
  const parts = sections(text);
  for (const heading of sections(templates[kind]).keys()) {
    if (!parts.get(heading)) throw new Error(`Заповніть розділ «${heading}».`);
  }
  if (/{{[^}]*}}|\b(?:TODO|TBD)\b/i.test(text)) throw new Error('У документі залишилися незаповнені поля.');
  if (kind === 'plan') {
    const version = state.approvals?.requirements?.version;
    if (!version || parts.get('Версія вимог') !== `v${version}`) {
      throw new Error('План має посилатися на чинну погоджену версію вимог.');
    }
    return;
  }
  if (state.questions.length || !/^Немає\.?$/iu.test(parts.get('Відкриті питання'))) {
    throw new Error('Є відкриті питання. Уточніть вимоги перед поданням.');
  }
  const requirements = items(parts.get('Функціональні вимоги'), /^- (FR-\d{3,})\s+\S.*$/, 'FR');
  const criteria = items(parts.get('Критерії приймання'), /^- (AC-\d{3,}) \[(FR-\d{3,})\]\s+\S.*$/, 'AC');
  const covered = new Set(criteria.values());
  for (const id of covered) if (!requirements.has(id)) throw new Error(`Критерій посилається на невідому вимогу ${id}.`);
  for (const id of requirements.keys()) if (!covered.has(id)) throw new Error(`Для ${id} бракує критерію приймання.`);
}
