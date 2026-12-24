#!/usr/bin/env node
// The rules and the computer player. Prints {"cases": [{"id", "status"}]}; exits 0 only when all pass. Reasons: stderr.
// app/game.js runs in an empty page of a Chrome (see chrome.cjs) and only answers questions. What is right is known
// and compared here, in a process that never loads it: code under test cannot write its own report.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { launch } = require("./chrome.cjs");

const GAME = path.join(__dirname, "..", "app", "game.js");
const b = (text) => [...text].map((c) => (c === "." ? "" : c));
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const free = (board) => board.flatMap((c, i) => (c === "" ? [i] : []));
// Every value random() may give that matters here: the ends and steps between them.
const DICE = [0, 0.12, 0.25, 0.37, 0.5, 0.62, 0.75, 0.87, 0.999999];

// The rules once more, for walking through games without asking the code under test who won.
const winner = (board) => { const l = LINES.find(([x, y, z]) => board[x] && board[x] === board[y] && board[x] === board[z]); return l ? board[l[0]] : null; };
const over = (board) => winner(board) !== null || free(board).length === 0;
const turn = (board) => (free(board).length % 2 ? "X" : "O");
const put = (board, i) => board.map((c, k) => (k === i ? turn(board) : c));

let ask = null;                                        // an expression in the page, its value here
const text = (value) => JSON.stringify(value);
/** For each board the moves the computer makes over all values of random(). */
const choices = (boards, level) => ask(`${text(boards)}.map((b) => ${text(DICE)}.map((d) => XO.choose(b, ${text(level)}, () => d)))`);

const cases = {
  "empty-board": async () => {
    assert.deepEqual(await ask("XO.empty()"), Array(9).fill(""));
    assert.equal(await ask("XO.empty() !== XO.empty()"), true);
  },
  "turns-alternate": async () => {
    for (const [board, who] of [[".........", "X"], ["X........", "O"], ["XO.......", "X"], ["XXXOO....", null], ["XOXXOOOXX", null]]) {
      assert.equal(await ask(`XO.turn(${text(b(board))})`), who);
    }
  },
  "every-line-wins": async () => {
    for (const line of LINES) {
      for (const mark of ["X", "O"]) {
        const board = b(".........").map((_, i) => (line.includes(i) ? mark : ""));
        assert.deepEqual(await ask(`XO.result(${text(board)})`), { state: "won", winner: mark, line });
      }
    }
  },
  "a-draw-has-no-winner": async () => {
    assert.deepEqual(await ask(`XO.result(${text(b("XOXXOOOXX"))})`), { state: "draw", winner: null, line: null });
    assert.deepEqual(await ask(`XO.result(${text(b("XO......."))})`), { state: "playing", winner: null, line: null });
  },
  "play-puts-the-mark": async () => {
    const { before, after, next } = await ask("(() => { const before = XO.empty(), after = XO.play(before, 4); return { before, after, next: XO.play(after, 0) }; })()");
    assert.deepEqual(after, b("....X...."));
    assert.deepEqual(before, b("........."));
    assert.deepEqual(next, b("O...X...."));
  },
  "play-refuses": async () => {
    assert.equal(await ask(`XO.play(${text(b("X........"))}, 0)`), null);
    for (const bad of ["-1", "9", "1.5", '"1"', "null", "undefined", "NaN"]) assert.equal(await ask(`XO.play(XO.empty(), ${bad})`), null);
    assert.equal(await ask(`XO.play(${text(b("XXXOO...."))}, 8)`), null);
  },
  "easy-plays-any-free-cell": async () => {
    const board = b("X.O...X..");
    const seen = new Set((await choices([board], "easy"))[0]);
    for (const i of seen) assert.ok(free(board).includes(i));
    assert.ok(seen.size >= 4, "easy must reach most free cells");
  },
  "medium-wins-then-blocks": async () => {
    for (const moves of await choices(["XX.OO....", "OO.XX...X", "XX..O...."].map(b), "medium")) assert.deepEqual(new Set(moves), new Set([2]));
  },
  "hard-takes-the-quickest-win": async () => {
    // 2 wins now; 4 would win as well, one move later.
    assert.deepEqual(new Set((await choices([b("XX.O....O")], "hard"))[0]), new Set([2]));
  },
  "hard-never-loses": async () => {
    // Every game a person can play against it, for either side and for every choice it makes among equal moves: one
    // move deeper at a time, all positions of a depth in one question.
    for (const computer of ["X", "O"]) {
      let boards = [b(".........")];
      while (boards.length) {
        const results = await ask(`${text(boards)}.map((b) => XO.result(b))`);
        boards.forEach((board, k) => {
          assert.equal(results[k].winner, winner(board), `who won: ${board}`);
          assert.equal(results[k].state !== "playing", over(board), `is it over: ${board}`);
          assert.ok([null, computer].includes(winner(board)), `lost as ${computer}: ${board}`);
        });
        const open = boards.filter((board) => !over(board));
        const mine = open.length && turn(open[0]) === computer;       // one depth, so the same side everywhere
        const moves = mine ? await choices(open, "hard") : open.map(free);
        const next = new Map();
        open.forEach((board, k) => {
          for (const i of new Set(moves[k])) {
            assert.ok(free(board).includes(i), `move ${i} on ${board}`);
            const after = put(board, i);
            next.set(after.join("-"), after);
          }
        });
        boards = [...next.values()];
      }
    }
  },
  "hard-varies-its-opening": async () => {
    assert.ok(new Set((await choices([b(".........")], "hard"))[0]).size >= 3);
  },
  "choose-leaves-the-board-alone": async () => {
    for (const level of ["easy", "medium", "hard"]) {
      assert.deepEqual(await ask(`(() => { const b = ${text(b("X...O...."))}; XO.choose(b, "${level}"); return b; })()`), b("X...O...."));
      assert.equal(await ask(`XO.choose(${text(b("XXXOO...."))}, "${level}")`), null);
    }
  },
};

async function suite() {
  const source = fs.existsSync(GAME) ? fs.readFileSync(GAME, "utf8") : null;
  const browser = await launch();
  const results = [];
  try {
    for (const [id, run] of Object.entries(cases)) {
      let status = "pass";
      const page = await browser.open({ url: "about:blank" });
      ask = page.evaluate;
      try {
        assert.ok(source !== null, "there is no app/game.js");
        await page.evaluate(`${source}\n;void 0`);
        await run();
        assert.deepEqual(page.errors, [], "the code reported errors");
      } catch (error) {
        status = "fail";
        process.stderr.write(`${id}: ${String(error && error.message).split("\n")[0]}\n`);
      }
      await page.close();
      results.push({ id, status });
    }
  } finally { await browser.close(); }
  process.stdout.write(`${JSON.stringify({ cases: results })}\n`);
  return results.every((r) => r.status === "pass") ? 0 : 1;
}

suite().then((code) => { process.exitCode = code; }).catch((error) => { process.stderr.write(`${error.stack}\n`); process.exitCode = 2; });
