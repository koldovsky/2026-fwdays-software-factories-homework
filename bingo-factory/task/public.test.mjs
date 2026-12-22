import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completedLines, createBoard } from '../src/bingo.mjs';

test('a board has 25 cells and FREE in the centre', () => {
  const board = createBoard();
  assert.equal(board.length, 25);
  assert.equal(board[12], 'FREE');
});

test('a full first row is a line', () => {
  assert.deepEqual(completedLines(Array.from({ length: 25 }, (_, i) => i < 5)), ['row-0']);
});
