import assert from 'node:assert/strict';
import { test } from 'node:test';
import { genderedWords } from './gender.mjs';

const withGender = [
  'Користувач [email] отримав дозвіл',
  'Користувач [email] отримала дозвіл',
  'Користувач [email] отримали дозвіл',
  'Команда «[team]» втратила доступ',
  'Строк дії API-ключа «[key_name]» минув [date]',
  'Користувач [email] увійшов у систему',
  'Користувач [email] авторизувався',
  'Адміністратор [actor] зберіг налаштування',
  'Адміністратор [actor] перевів [email] до команди «[team]»',
];

const withoutGender = [
  'Користувачу [email] надано дозвіл',
  'Користувачу [email] було надано дозвіл',
  'Адміністратор [actor]: видалено роль «[role]»',
  // Чорновий пошук помилково вважав «Невдала» дієсловом.
  'Невдала спроба входу для [email] з IP [ip]',
  'Змінено набір прав ролі «[role]»',
  'Завантажено файли. Кількість запитів: [requests]',
  // Безособове «вдалося» та іменники із «закінченням минулого часу».
  'Користувачу [email] не вдалося увійти',
  'Переглянуто журнали аудиту',
];

test('текст із родом відхиляється', () => {
  for (const text of withGender) assert.notDeepEqual(genderedWords(text), [], text);
});

test('безособовий текст проходить', () => {
  for (const text of withoutGender) assert.deepEqual(genderedWords(text), [], text);
});
