// Тести самих перевірок. Holdout тут вигаданий: справжній лежить поза репозиторієм.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { buildPage, checkRecords, holdoutProblems, readRecords } from './checks.mjs';
import { genderedWords } from './gender.mjs';
import { renderProblems } from './render.mjs';

const baseline = [
  { key: 'a.got', text: 'Користувач [email] отримав дозвіл' },
  { key: 'a.renamed', text: 'Адміністратор [actor] перейменував «[old_role]» на «[new_role]»' },
  { key: 'a.failed', text: 'Користувач [email] не зміг увійти' },
  { key: 'a.done', text: 'Оплату на суму [amount] проведено' },
];
const good = [
  { key: 'a.got', text: 'Користувачу [email] надано дозвіл' },
  { key: 'a.renamed', text: 'Адміністратор [actor]: перейменовано «[old_role]» на «[new_role]»' },
  { key: 'a.failed', text: 'Користувачу [email] не вдалося увійти' },
  { key: 'a.done', text: 'Оплату на суму [amount] проведено' },
];
// Те, що підтвердив product owner.
const scope = ['a.got', 'a.renamed', 'a.failed'];
const holdout = { 'a.got': ['надано', 'дозвіл|право'] };
const withText = (key, text) => good.map((record) => (record.key === key ? { key, text } : record));
const failed = (candidate) => Object.keys(checkRecords(baseline, candidate, holdout, scope));

test('правильний кандидат проходить усі перевірки', () => {
  assert.deepEqual(checkRecords(baseline, good, holdout, scope), {});
});

// Один дефект – одна, саме очікувана перевірка.
const defects = [
  ['gender', 'a.failed', 'Користувачу [email] не вдалося увійти, бо отримала відмову'],
  ['impersonal', 'a.failed', 'Користувач [email] не може увійти'],
  ['placeholders', 'a.failed', 'Користувачу не вдалося увійти'],
  ['placeholders', 'a.failed', 'Користувачу [email] [пошта] не вдалося увійти'],
  ['values', 'a.failed', 'Користувачу [email] (olena) не вдалося увійти'],
  ['symbols', 'a.failed', 'Користувачу [email] не вдалося увійти <'],
  ['order', 'a.renamed', 'Адміністратор [actor]: перейменовано «[new_role]» на «[old_role]»'],
  ['negation', 'a.failed', 'Користувачу [email] вдалося увійти'],
  ['holdout', 'a.got', 'Користувачу [email] видано дозвіл'],
  ['scope', 'a.done', 'Проведено оплату на суму [amount]'],
  ['missed', 'a.got', 'Користувач [email] отримав дозвіл'],
];
for (const [check, key, text] of defects) {
  test(`відхиляє «${check}»: ${text}`, () => assert.deepEqual(failed(withText(key, text)), [check]));
}

test('без підтвердження не можна змінити жоден запис', () => {
  assert.deepEqual(checkRecords(baseline, good, holdout, []), { scope });
});

test('відхиляє зайвий, пропущений, повторений і переставлений запис', () => {
  assert.deepEqual(failed(good.slice(1)), ['keys']);
  assert.deepEqual(failed([...good, good[0]]), ['keys']);
  assert.deepEqual(failed([...good, { key: 'a.new', text: 'Додано' }]), ['keys']);
  assert.deepEqual(failed([good[1], good[0], ...good.slice(2)]), ['keys']);
});

test('відхиляє кандидата неправильної форми', () => {
  for (const candidate of [null, 'ACCEPTED', [{ key: 'a.got' }], [{ ...good[0], approved: true }]]) {
    assert.deepEqual(failed(candidate), ['format']);
  }
});

test('звіт про holdout називає лише ключ, а не очікувані слова', () => {
  const report = checkRecords(baseline, withText('a.got', 'Користувачу [email] видано дозвіл'), holdout, scope);
  assert.deepEqual(report, { holdout: ['a.got'] });
});

const many = Array.from('abcdefghij', (letter) => ({ key: `u.${letter}`, text: 'Користувач [email] отримав дозвіл' }));
const full = Object.fromEntries(many.map(({ key }) => [key, ['надано']]));

test('помилки в holdout не цитують його вміст', () => {
  assert.deepEqual(holdoutProblems(full, many), []);
  assert.deepEqual(holdoutProblems({ 'u.a': ['надано'] }, many), ['записів 1, треба щонайменше 10']);
  const { 'u.a': first, ...rest } = full;
  assert.deepEqual(holdoutProblems({ 'таємний.ключ': first, ...rest }, many), ['запис №1: невідомий ключ']);
  assert.deepEqual(holdoutProblems({ ...full, 'u.a': ['отримав'] }, many), ['запис №1: очікуване слово має рід']);
  assert.deepEqual(holdoutProblems({ ...full, 'u.a': [] }, many), ['запис №1: потрібен непорожній список слів']);
});

const page = await readFile(new URL('../../audit-templates/index.html', import.meta.url), 'utf8');

test('у поточному проєкті 78 записів із родом', () => {
  assert.equal(readRecords(page).filter(({ text }) => genderedWords(text).length).length, 78);
});

test('приклади для здачі: у broken.json рівно один дефект, fixed.json проходить', async () => {
  const records = readRecords(page);
  const expected = { broken: { scope: ['user.revoked_permission'] }, fixed: {} };
  for (const [name, errors] of Object.entries(expected)) {
    const { scope, texts } = JSON.parse(await readFile(new URL(`demo/${name}.json`, import.meta.url), 'utf8'));
    const candidate = records.map(({ key, text }) => ({ key, text: texts[key] ?? text }));
    assert.deepEqual(checkRecords(records, candidate, {}, scope), errors, name);
  }
});

test('текст агента не може закрити тег script', () => {
  const records = readRecords(page);
  records[0].text = '</script><script>alert(1)</script>';
  const built = buildPage(page, records);
  assert.ok(!built.includes('<script>alert'));
  assert.deepEqual(readRecords(built), records);
});

test('сторінка: міняється лише текст зміненого запису, решта файла та сама', () => {
  assert.equal(buildPage(page, readRecords(page)), page);
  const records = readRecords(page);
  records[1].text = 'Новий «текст» із "лапками" та $& [email]';
  const built = buildPage(page, records);
  const before = page.split('\n');
  const changed = built.split('\n').filter((line, index) => line !== before[index]);
  assert.equal(changed.length, 1, `змінено рядків: ${changed.length}`);
  assert.deepEqual(readRecords(built), records);
});

test('сторінка: оригінал показує 100 подій, а з невідомим плейсхолдером – ні', async () => {
  assert.deepEqual(await renderProblems(page, 100), []);
  const records = readRecords(page);
  records[0].text += ' [nobody]';
  const problems = await renderProblems(buildPage(page, records), 100);
  assert.ok(problems.includes('помилка скрипта на сторінці'), problems.join('; '));
});
