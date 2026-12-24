#!/usr/bin/env node
// The page in a real Chrome, opened from disk, with real clicks and keys.
//   node tests/browser.cjs                 the suite: prints {"cases": [{"id", "status"}]}; reasons go to stderr
//   node tests/browser.cjs play "STEPS"    plays the steps and prints how the page stands then
//   node tests/browser.cjs shot DIR        screenshots, for people
// STEPS, with a space between: r1c1 (row, column), mode:two, level:hard, side:O, new, undo, reset, reload, wait,
// store:TEXT (puts TEXT where the page keeps its state).
"use strict";
const assert = require("node:assert/strict");
const { launch, sleep } = require("./chrome.cjs");

const label = (name, value) => `label:has(input[name="${name}"][value="${value}"]), label[for="${name}-${value}"]`;
const cell = (i) => `#board [data-cell="${i}"]`;
const SETTLED = `document.querySelector("#board") && document.querySelector("#board").getAttribute("aria-busy") !== "true"`;

const look = (page) => page.evaluate(`(() => {
  const cells = [...document.querySelectorAll("#board [data-cell]")];
  const count = (id) => Number(document.querySelector(id).dataset.count);
  return {
    board: cells.map((c) => c.dataset.mark || ".").join(""),
    line: cells.filter((c) => c.hasAttribute("data-win")).map((c) => c.dataset.cell).join("-"),
    state: document.querySelector("#status").dataset.state,
    score: [count("#score-x"), count("#score-o"), count("#score-draw")].join("-"),
  };
})()`);

async function choose(page, name, value) {
  await page.click(label(name, value));
  assert.equal(await page.evaluate(`document.querySelector('input[name="${name}"]:checked').value`), value, `${name}: ${value} not chosen`);
}

async function steps(page, list) {
  for (const step of list) {
    const at = step.match(/^r([1-3])c([1-3])$/);
    if (at) await page.click(cell((at[1] - 1) * 3 + (at[2] - 1)));
    else if (/^(mode|level|side):/.test(step)) await choose(page, ...step.split(":"));
    else if (["new", "undo", "reset"].includes(step)) await page.click(`#${step}`);
    else if (step === "reload") await page.reload();
    else if (step.startsWith("store:")) await page.evaluate(`localStorage.setItem("xo-v1", ${JSON.stringify(step.slice(6))})`);
    else if (step === "wait") await sleep(1200);
    else throw new Error(`no such step: ${step}`);
  }
}

const X_WINS = ["mode:two", "r1c1", "r2c1", "r1c2", "r2c2", "r1c3"];
const DRAW = ["mode:two", "r1c1", "r1c2", "r1c3", "r2c2", "r2c1", "r2c3", "r3c2", "r3c1", "r3c3"];

const cases = {
  "starts-ready": [{}, async (page) => {
    assert.deepEqual(await look(page), { board: ".........", line: "", state: "x-turn", score: "0-0-0" });
    assert.deepEqual(await page.evaluate(`["mode", "level", "side"].map((n) => document.querySelector('input[name="' + n + '"]:checked').value)`),
      ["computer", "medium", "X"]);
    assert.ok(await page.evaluate(`[...document.querySelectorAll("#board button[data-cell]")].every((c) => c.getAttribute("aria-label"))`), "cells need labels");
    assert.ok(await page.evaluate(`document.querySelector("#undo").disabled`), "nothing to take back yet");
    assert.ok(await page.evaluate(`document.querySelector("#status").textContent.trim().length > 3`), "status says nothing");
    assert.ok(await page.evaluate(`document.fonts.ready.then(() => document.fonts.check("20px Caveat", "Хід"))`), "Caveat is not there");
  }],
  "two-people-play-to-a-win": [{}, async (page) => {
    await steps(page, X_WINS);
    assert.deepEqual(await look(page), { board: "XXXOO....", line: "0-1-2", state: "x-wins", score: "1-0-0" });
    await steps(page, ["r3c3"]);
    assert.equal((await look(page)).board, "XXXOO....");
  }],
  "a-draw-is-counted": [{}, async (page) => {
    await steps(page, DRAW);
    assert.deepEqual(await look(page), { board: "XOXXOOOXX", line: "", state: "draw", score: "0-0-1" });
  }],
  "settings-follow-the-mode": [{}, async (page) => {
    const hidden = `["level", "side"].map((n) => document.querySelector('input[name="' + n + '"]').closest("fieldset").hidden)`;
    assert.deepEqual(await page.evaluate(hidden), [false, false]);
    await steps(page, ["mode:two"]);
    assert.deepEqual(await page.evaluate(hidden), [true, true]);
    assert.ok(await page.evaluate(`getComputedStyle(document.querySelector('input[name="level"]').closest("fieldset")).display === "none"`), "hidden must not be shown by CSS");
  }],
  "the-computer-answers": [{}, async (page) => {
    await steps(page, ["r2c2"]);
    assert.equal(await page.evaluate(`document.querySelector("#board").getAttribute("aria-busy")`), "true");
    await page.until(SETTLED, "the computer's move");
    const { board, state } = await look(page);
    assert.equal(board.replaceAll(".", "").split("").sort().join(""), "OX");
    assert.equal(state, "x-turn");
  }],
  "the-computer-opens-for-o": [{}, async (page) => {
    await steps(page, ["side:O"]);
    await page.until(`document.querySelectorAll('#board [data-mark="X"]').length === 1`, "the opening move");
    assert.equal((await look(page)).state, "o-turn");
    assert.ok(await page.evaluate(`document.querySelector("#undo").disabled`), "its opening is not to be taken back");
  }],
  "undo-takes-back": [{}, async (page) => {
    await steps(page, ["mode:two", "r1c1", "r2c2", "undo"]);
    assert.deepEqual(await look(page), { board: "X........", line: "", state: "o-turn", score: "0-0-0" });
    await steps(page, ["mode:computer", "r2c2"]);
    await page.until(SETTLED, "the computer's move");
    await steps(page, ["undo"]);
    assert.deepEqual(await look(page), { board: ".........", line: "", state: "x-turn", score: "0-0-0" });
  }],
  "new-game-keeps-the-score": [{}, async (page) => {
    await steps(page, [...X_WINS, "new"]);
    assert.deepEqual(await look(page), { board: ".........", line: "", state: "x-turn", score: "1-0-0" });
    await steps(page, ["reset"]);
    assert.equal((await look(page)).score, "0-0-0");
  }],
  "a-reload-keeps-everything": [{}, async (page) => {
    await steps(page, [...X_WINS, "new", "r2c2", "reload"]);
    assert.deepEqual(await look(page), { board: "....X....", line: "", state: "o-turn", score: "1-0-0" });
    assert.equal(await page.evaluate(`document.querySelector('input[name="mode"]:checked').value`), "two");
    await steps(page, ["undo"]);
    assert.equal((await look(page)).board, ".........");
  }],
  "broken-storage-is-survived": [{ before: `Object.defineProperty(window, "localStorage", { get() { throw new Error("no storage here"); } });` }, async (page) => {
    await steps(page, X_WINS);
    assert.equal((await look(page)).state, "x-wins");
  }],
  "keys-play-too": [{}, async (page) => {
    await steps(page, ["mode:two"]);
    const at = () => page.evaluate(`document.activeElement.dataset.cell`);
    await page.evaluate(`document.querySelector('#board [data-cell="0"]').focus()`);
    await page.key("ArrowLeft");
    assert.equal(await at(), "0");
    await page.key("ArrowRight");
    await page.key("ArrowDown");
    assert.equal(await at(), "4");
    await page.key("Enter");
    assert.equal(await at(), "4");
    await page.key("ArrowUp");
    await page.key(" ");
    assert.equal((await look(page)).board, ".O..X....");
  }],
  "fits-a-phone": [{ width: 360, height: 640 }, async (page) => {
    const size = await page.evaluate(`(() => {
      const box = (e) => e.getBoundingClientRect();
      const board = box(document.querySelector("#board"));
      const targets = [...document.querySelectorAll("#board button, #new, #undo, #reset")]
        .concat([...document.querySelectorAll("input[type=radio]")].map((r) => r.labels[0]));
      return { wide: document.documentElement.scrollWidth, bottom: board.bottom, board: board.width,
               small: targets.filter((e) => box(e).height < 44).map((e) => e.id || e.textContent.trim()) };
    })()`);
    assert.ok(size.wide <= 360, `scrolls sideways: ${size.wide}px`);
    assert.ok(size.bottom <= 640, `the board ends at ${Math.round(size.bottom)}px of 640`);
    assert.ok(size.board >= 240, `the board is only ${Math.round(size.board)}px wide`);
    assert.deepEqual(size.small, []);
  }],
  "fits-a-desktop": [{ width: 1280, height: 720 }, async (page) => {
    const { wide, high, bottom } = await page.evaluate(`({ wide: document.documentElement.scrollWidth,
      high: document.querySelector("#board").getBoundingClientRect().height, bottom: document.querySelector("#board").getBoundingClientRect().bottom })`);
    assert.ok(wide <= 1280, `scrolls sideways: ${wide}px`);
    assert.ok(high >= 360, `the board is only ${Math.round(high)}px high`);
    assert.ok(bottom <= 720, `the board ends at ${Math.round(bottom)}px of 720`);
  }],
  "day-and-night": [{ dark: true }, async (page) => {
    const ground = () => page.evaluate(`(() => { const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      for (const e of [document.documentElement, document.body]) { c.fillStyle = getComputedStyle(e).backgroundColor; c.fillRect(0, 0, 1, 1); }
      const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data; return a ? (r + g + b) / 3 : 255; })()`);
    const theme = (value) => page.evaluate(`void document.documentElement.setAttribute("data-theme", ${JSON.stringify(value)})`);
    assert.ok(await ground() < 70, "night must be dark");
    await theme("light");
    assert.ok(await ground() > 200, "data-theme=light must win over the system");
    await theme("dark");
    assert.ok(await ground() < 70, "data-theme=dark must be dark");
  }],
};

async function suite() {
  const browser = await launch();
  const results = [];
  try {
    for (const [id, [options, run]] of Object.entries(cases)) {
      let status = "pass";
      const page = await browser.open(options);
      try {
        await run(page);
        assert.deepEqual(page.errors, [], "the page reported errors");
      } catch (error) {
        status = "fail";
        process.stderr.write(`${id}: ${String(error && error.message).split("\n").slice(0, 3).join(" ")}\n`);
      }
      await page.close();
      results.push({ id, status });
    }
  } finally { await browser.close(); }
  process.stdout.write(`${JSON.stringify({ cases: results })}\n`);
  return results.every((r) => r.status === "pass") ? 0 : 1;
}

async function play(text) {
  const browser = await launch();
  try {
    const page = await browser.open();
    await steps(page, text.split(" ").filter(Boolean));
    const { board, ...rest } = await look(page);
    const count = (mark) => board.split(mark).length - 1;
    process.stdout.write(`${JSON.stringify({ ...rest, xs: count("X"), os: count("O"), errors: page.errors.length })}\n`);
    return 0;
  } finally { await browser.close(); }
}

async function shot(dir) {
  const browser = await launch();
  const game = ["r2c2", "r1c1", "r1c3", "r3c1", "r2c1", "r2c3"];
  try {
    for (const [name, options, list] of [
      ["desktop-day", { width: 1280, height: 720 }, ["mode:two", ...game]],
      ["desktop-night-win", { width: 1280, height: 720, dark: true }, [...X_WINS, "new", ...X_WINS.slice(1)]],
      ["pane-computer", { width: 720, height: 800 }, []],
      ["phone-day", { width: 360, height: 640 }, [...DRAW, "new", ...X_WINS.slice(1)]],
    ]) {
      const page = await browser.open(options);
      await steps(page, list);
      await sleep(1200);
      await page.evaluate("scrollTo(0, 0)");
      await page.screenshot(`${dir}/${name}.png`);
      await page.close();
    }
    return 0;
  } finally { await browser.close(); }
}

const [command, argument] = process.argv.slice(2);
(command === "play" ? play(argument || "") : command === "shot" ? shot(argument || ".") : suite())
  .then((code) => { process.exitCode = code; })
  .catch((error) => { process.stderr.write(`${error.stack}\n`); process.exitCode = 2; });
