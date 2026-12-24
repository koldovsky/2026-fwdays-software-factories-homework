#!/usr/bin/env node
// The rules and the computer player. Prints {"cases": [{"id", "status"}]}; exits 0 only when all pass. Reasons: stderr.
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");

let XO = null;
let broken = null;
try { XO = require(path.join(__dirname, "..", "app", "game.js")); } catch (error) { broken = error; }

const b = (text) => [...text].map((c) => (c === "." ? "" : c));
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const free = (board) => board.flatMap((c, i) => (c === "" ? [i] : []));
// Every value random() may give that matters here: the ends and steps between them.
const DICE = [0, 0.12, 0.25, 0.37, 0.5, 0.62, 0.75, 0.87, 0.999999];

const cases = {
  "empty-board": () => {
    assert.deepEqual(XO.empty(), Array(9).fill(""));
    assert.notEqual(XO.empty(), XO.empty());
  },
  "turns-alternate": () => {
    assert.equal(XO.turn(XO.empty()), "X");
    assert.equal(XO.turn(b("X........")), "O");
    assert.equal(XO.turn(b("XO.......")), "X");
    assert.equal(XO.turn(b("XXXOO....")), null);
    assert.equal(XO.turn(b("XOXXOOOXX")), null);
  },
  "every-line-wins": () => {
    for (const line of LINES) {
      for (const mark of ["X", "O"]) {
        const board = XO.empty();
        for (const i of line) board[i] = mark;
        assert.deepEqual(XO.result(board), { state: "won", winner: mark, line });
      }
    }
  },
  "a-draw-has-no-winner": () => {
    assert.deepEqual(XO.result(b("XOXXOOOXX")), { state: "draw", winner: null, line: null });
    assert.deepEqual(XO.result(b("XO.......")), { state: "playing", winner: null, line: null });
  },
  "play-puts-the-mark": () => {
    const before = XO.empty();
    const after = XO.play(before, 4);
    assert.deepEqual(after, b("....X...."));
    assert.deepEqual(before, XO.empty());
    assert.deepEqual(XO.play(after, 0), b("O...X...."));
  },
  "play-refuses": () => {
    assert.equal(XO.play(b("X........"), 0), null);
    for (const bad of [-1, 9, 1.5, "1", null, undefined, NaN]) assert.equal(XO.play(XO.empty(), bad), null);
    assert.equal(XO.play(b("XXXOO...."), 8), null);
  },
  "easy-plays-any-free-cell": () => {
    const board = b("X.O...X..");
    const seen = new Set(DICE.map((d) => XO.choose(board, "easy", () => d)));
    for (const i of seen) assert.ok(free(board).includes(i));
    assert.ok(seen.size >= 4, "easy must reach most free cells");
  },
  "medium-wins-then-blocks": () => {
    for (const d of DICE) {
      assert.equal(XO.choose(b("XX.OO...."), "medium", () => d), 2);
      assert.equal(XO.choose(b("OO.XX...X"), "medium", () => d), 2);
      assert.equal(XO.choose(b("XX..O...."), "medium", () => d), 2);
    }
  },
  "hard-takes-the-quickest-win": () => {
    // 2 wins now; 4 would win as well, one move later.
    for (const d of DICE) assert.equal(XO.choose(b("XX.O....O"), "hard", () => d), 2);
  },
  "hard-never-loses": () => {
    // Every game a person can play against it, for either side and for every choice it makes among equal moves.
    for (const computer of ["X", "O"]) {
      const seen = new Set();
      const walk = (board) => {
        const key = board.join("-");
        if (seen.has(key)) return;
        seen.add(key);
        const { state, winner } = XO.result(board);
        if (state !== "playing") {
          assert.ok(winner === null || winner === computer, `lost as ${computer}: ${board}`);
          return;
        }
        const moves = XO.turn(board) === computer
          ? new Set(DICE.map((d) => XO.choose(board, "hard", () => d)))
          : free(board);
        for (const i of moves) {
          const next = XO.play(board, i);
          assert.ok(next, `move ${i} on ${board}`);
          walk(next);
        }
      };
      walk(XO.empty());
    }
  },
  "hard-varies-its-opening": () => {
    assert.ok(new Set(DICE.map((d) => XO.choose(XO.empty(), "hard", () => d))).size >= 3);
  },
  "choose-leaves-the-board-alone": () => {
    for (const level of ["easy", "medium", "hard"]) {
      const board = b("X...O....");
      XO.choose(board, level);
      assert.deepEqual(board, b("X...O...."));
      assert.equal(XO.choose(b("XXXOO...."), level), null);
    }
  },
};

const results = [];
for (const [id, run] of Object.entries(cases)) {
  let status = "pass";
  try {
    if (broken) throw broken;
    run();
  } catch (error) {
    status = "fail";
    process.stderr.write(`${id}: ${String(error && error.message).split("\n")[0]}\n`);
  }
  results.push({ id, status });
}
process.stdout.write(`${JSON.stringify({ cases: results })}\n`);
process.exitCode = results.every((r) => r.status === "pass") ? 0 : 1;
