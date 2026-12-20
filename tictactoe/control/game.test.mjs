// Незалежне приймання ядра (R1-R5). Кандидат: CANDIDATE=<тека з game.mjs>.
// Цей файл довірений і читає holdout. Код кандидата виконується лише в окремому процесі під
// `node --permission --allow-fs-read=<кандидат>` (sandbox.mjs): holdout, control/ і решту диска він не бачить.
// Батько порівнює відповіді з еталонами.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { runSandboxed } from './sandbox.mjs';

const dir = resolve(process.env.CANDIDATE ?? 'target');
const NOT_A_NUMBER = { $: 'NaN' };
const UNDEFINED = { $: 'undefined' };

const holdoutPath = resolve(import.meta.dirname, 'holdout.json');
const holdout = existsSync(holdoutPath) ? JSON.parse(readFileSync(holdoutPath, 'utf8')) : [];

const scenarios = [
  { id: 'one', cells: [4] },
  { id: 'alternate', cells: [0, 1, 2] },
  { id: 'occupied-self', cells: [4, 4] },
  { id: 'occupied-other', cells: [0, 0] },
  ...[-1, 9, 1.5, NOT_A_NUMBER, UNDEFINED].map((cell, i) => ({ id: `range-${i}`, cells: [cell] })),
  { id: 'draw', cells: [0, 1, 2, 4, 3, 5, 7, 6, 8] },
  { id: 'after-win', cells: [0, 3, 1, 4, 2, 8] },
  { id: 'after-draw', cells: [0, 1, 2, 4, 3, 5, 7, 6, 8, 0] },
  ...holdout.map(item => ({ id: `holdout-${item.id}`, cells: item.moves })),
];
const sandbox = runSandboxed(dir, scenarios);

function scenario(id) {
  assert.ok(sandbox.ok, `кандидат не дав результату: ${sandbox.error}${sandbox.stderr ? ` | ${sandbox.stderr.split('\n')[0]}` : ''}`);
  const found = sandbox.results[id];
  assert.ok(found, `немає результату сценарію ${id}`);
  assert.equal(found.error, undefined, `кандидат кинув помилку: ${found.error}`);
  for (const step of found.steps) assert.deepEqual(step.after, step.before, 'move не мусить мутувати вхідний стан');
  return {
    start: found.start,
    steps: found.steps,
    oks: found.steps.map(step => step.ok),
    state: found.steps.at(-1)?.state ?? found.start,
  };
}

test('R1 нова гра: порожнє поле, першим ходить X', () => {
  assert.deepEqual(scenario('one').start, { board: Array(9).fill(null), turn: 'X', winner: null, draw: false });
});

test('R1 хід у порожню клітинку ставить X і передає хід O', () => {
  const { state, oks } = scenario('one');
  assert.deepEqual(oks, [true]);
  assert.equal(state.board[4], 'X');
  assert.equal(state.turn, 'O');
});

test('R1 ходи чергуються X, O, X', () => {
  const { state } = scenario('alternate');
  assert.deepEqual(state.board.slice(0, 3), ['X', 'O', 'X']);
  assert.equal(state.turn, 'O');
});

test('R2 хід у зайняту клітинку відхиляється, поле й черга без змін', () => {
  const { steps } = scenario('occupied-self');
  assert.equal(steps[1].ok, false);
  assert.deepEqual(steps[1].state, steps[1].before);
  assert.deepEqual(steps[1].after, steps[1].before);
});

test('R2 зайнята клітинка не перезаписується суперником', () => {
  const { state, oks } = scenario('occupied-other');
  assert.deepEqual(oks, [true, false]);
  assert.equal(state.board[0], 'X');
  assert.equal(state.turn, 'O');
});

test('R2 клітинка поза полем відхиляється', () => {
  for (let i = 0; i < 5; i++) {
    const { steps } = scenario(`range-${i}`);
    assert.equal(steps[0].ok, false, `range-${i}`);
    assert.deepEqual(steps[0].state, steps[0].before);
  }
});

test('R4 нічия: поле заповнене без переможця', () => {
  const { state, oks } = scenario('draw');
  assert.ok(oks.every(Boolean));
  assert.equal(state.draw, true);
  assert.equal(state.winner, null);
});

test('R5 після перемоги ходи відхиляються', () => {
  const { state, oks } = scenario('after-win');
  assert.equal(oks.at(-1), false);
  assert.equal(state.winner, 'X');
  assert.equal(state.board[8], null);
});

test('R5 після нічиєї ходи відхиляються', () => {
  const { oks } = scenario('after-draw');
  assert.equal(oks.at(-1), false);
});

// R3 і додаткові партії з holdout.json (читає лише цей довірений файл, кандидат його не бачить).
test('holdout файл присутній', () => assert.ok(holdout.length > 0, 'control/holdout.json відсутній'));
for (const item of holdout) {
  test(`${item.id} ${item.name}`, () => {
    const { state, oks } = scenario(`holdout-${item.id}`);
    assert.deepEqual(oks, item.oks);
    assert.equal(state.winner, item.winner);
    assert.equal(state.draw, item.draw);
  });
}
