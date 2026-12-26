// Перевірки кандидата за правилами rules.md. Агент цього файла не бачить.
import { genderedWords, words } from './gender.mjs';

export const MIN_HOLDOUT = 10;

const BLOCK = /(<script type="application\/json" id="templates">)([\s\S]*?)(<\/script>)/;
// Поле "text" запису так, як воно записане у файлі: назва поля й рядок у лапках.
const TEXT_FIELD = /("text"\s*:\s*)"(?:[^"\\]|\\.)*"/g;
const PLACEHOLDER = /\[[a-z_]+\]/g;
// Літери, цифри, пробіл і звичайні розділові знаки: без < > & = { } @ і переносів рядка.
const SYMBOLS = /^[\p{L}\p{M}\p{N} \u00a0«»„“”"'’ʼ:;,.!?()[\]\-–—/№%$₴€+_]+$/u;
// «надано», «видалено», «знято», «відкрито», а також «вдалося», «довелося».
const IMPERSONAL = /(?:ано|яно|ено|єно|ато|ито|уто|ято|рто)$|^(?:вдалося|вдалось|довелося|довелось)$/u;
const ADVERBS = new Set(['рано', 'погано', 'багато']);

const lowerWords = (text) => words(text.toLowerCase());
const isImpersonal = (word) => IMPERSONAL.test(word) && !ADVERBS.has(word);
const placeholders = (text) => (text.match(PLACEHOLDER) ?? []).sort().join();
// Латиниця й цифри поза плейсхолдерами: нових бути не може, бо це справжні значення.
const literals = (text) => text.replace(PLACEHOLDER, ' ').match(/[A-Za-z]+|\d+/g) ?? [];
const negations = (text) => lowerWords(text).filter((word) => word === 'не').length;
// Назви X, для яких [old_X] стоїть перед [new_X].
const oldFirst = (text) => [...text.matchAll(/\[old_([a-z_]+)\]/g)]
  .filter(({ index, 1: name }) => text.indexOf(`[new_${name}]`) > index)
  .map(([, name]) => name);
const normalize = (text) => text.normalize('NFC').toLowerCase().replace(/[’ʼ‘`]/g, "'").replace(/\s+/g, ' ');
// «надано|видано» – досить одного з варіантів.
const found = (item, text) => item.split('|').some((variant) => normalize(text).includes(normalize(variant.trim())));

export function readRecords(html) {
  const block = html.match(BLOCK);
  if (!block) throw new Error('у сторінці немає блоку id="templates"');
  return JSON.parse(block[2]);
}

// «<» екранується, щоб текст агента не міг закрити тег script і стати кодом.
const quote = (value, indent) => JSON.stringify(value, null, indent).replaceAll('<', '\\u003c');

// Коли ключі й порядок ті самі, у файлі міняються лише змінені тексти: решта лишається байт у байт.
// Інакший список перевірки відхиляють, тому заново він записується лише для показу в Chrome.
export function buildPage(html, records) {
  const old = readRecords(html);
  const sameKeys = records.length === old.length && records.every(({ key }, index) => key === old[index].key);
  let next = 0;
  const replaceText = (field, name) => {
    const { text } = records[next];
    return text === old[next++].text ? field : name + quote(text);
  };
  return html.replace(BLOCK, (match, open, body, close) => (sameKeys
    ? open + body.replace(TEXT_FIELD, replaceText) + close
    : `${open}\n${quote(records, 2)}\n${close}`));
}

// scope – ключі, які підтвердив product owner: міняти можна лише їх, і кожен має змінитися.
// Повертає {} для прийнятого кандидата, інакше {назва перевірки: ключі записів}.
export function checkRecords(baseline, candidate, holdout, scope) {
  const isRecord = (r) => typeof r?.key === 'string' && typeof r.text === 'string' && Object.keys(r).length === 2;
  if (!Array.isArray(candidate) || !candidate.every(isRecord)) {
    return { format: ['кандидат не є списком {key, text}'] };
  }

  const errors = {};
  const fail = (check, key) => (errors[check] ??= []).push(key);
  const texts = new Map(candidate.map(({ key, text }) => [key, text]));
  const expectedKeys = new Set(baseline.map(({ key }) => key));
  const seen = new Set();
  for (const { key } of candidate) {
    if (!expectedKeys.has(key) || seen.has(key)) fail('keys', key);
    seen.add(key);
  }

  const allowed = new Set(scope);
  for (const { key, text: before } of baseline) {
    const text = texts.get(key);
    if (text === undefined) {
      fail('keys', key);
      continue;
    }
    if (text === before) {
      if (allowed.has(key)) fail('missed', key);
      continue;
    }
    if (!allowed.has(key)) {
      fail('scope', key);
      continue;
    }
    // Далі лише змінені записи з підтвердженого списку.
    if (!SYMBOLS.test(text)) fail('symbols', key);
    if (placeholders(text) !== placeholders(before) || /[[\]]/.test(text.replace(PLACEHOLDER, ''))) {
      fail('placeholders', key);
    }
    const known = new Set(literals(before));
    if (literals(text).some((part) => !known.has(part))) fail('values', key);
    if (genderedWords(text).length) fail('gender', key);
    // Прибрали форму з родом – на її місці має бути безособова, а не порожнє місце.
    if (genderedWords(before).length && !lowerWords(text).some(isImpersonal)) fail('impersonal', key);
    if (oldFirst(before).some((name) => !oldFirst(text).includes(name))) fail('order', key);
    if (negations(text) !== negations(before)) fail('negation', key);
    if (Object.hasOwn(holdout, key) && !holdout[key].every((item) => found(item, text))) fail('holdout', key);
  }
  if (!errors.keys && candidate.some(({ key }, index) => key !== baseline[index].key)) fail('keys', 'порядок');
  return errors;
}

// Помилки в самому holdout. Повідомлення не цитують вміст файла, лише номер запису.
export function holdoutProblems(holdout, baseline) {
  if (!holdout || typeof holdout !== 'object' || Array.isArray(holdout)) return ['це не об’єкт {"ключ": ["слово"]}'];
  const entries = Object.entries(holdout);
  const texts = new Map(baseline.map(({ key, text }) => [key, text]));
  const problems = [];
  if (entries.length < MIN_HOLDOUT) problems.push(`записів ${entries.length}, треба щонайменше ${MIN_HOLDOUT}`);

  entries.forEach(([key, expected], index) => {
    const report = (what) => problems.push(`запис №${index + 1}: ${what}`);
    if (!texts.has(key)) return report('невідомий ключ');
    const isItem = (item) => typeof item === 'string' && item.split('|').every((variant) => variant.trim());
    if (!Array.isArray(expected) || !expected.length || !expected.every(isItem)) {
      return report('потрібен непорожній список слів');
    }
    if (expected.some((item) => item.split('|').every((variant) => genderedWords(variant).length))) {
      report('очікуване слово має рід');
    }
    const before = texts.get(key);
    if (!genderedWords(before).length && !expected.every((item) => found(item, before))) {
      report('запис без роду, а очікуваних слів у ньому немає');
    }
  });
  return problems;
}
