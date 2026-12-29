import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from './target/parse.mjs';

// Межа: слово до 1 000 000 літер. На довших (від кількох мільйонів) regex переповнює стек: RangeError.
const LETTERS = 1_000_000;
const words = {
  'суцільні літери': 'a'.repeat(LETTERS),
  'літери з комбінованим знаком': 'c\u030C'.repeat(LETTERS),
  'літери через дефіс': 'a-'.repeat(LETTERS - 1) + 'a'
};

for (const [name, word] of Object.entries(words)) {
  test(`слово з 1 млн літер лишається цілим: ${name}`, () => {
    const actual = parse(`Na ${word} konec`);
    // Не deepEqual: при збої він друкував би мільйони символів.
    assert.equal(actual.length, 3);
    assert.ok(actual[1] === word, 'слово змінено або розрізано');
  });
}
