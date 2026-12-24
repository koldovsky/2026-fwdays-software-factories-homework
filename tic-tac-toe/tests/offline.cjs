#!/usr/bin/env node
// Whatever the app loads or tries to load from elsewhere. Prints {"external": [...]}, which must be empty.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "app");
// Names of XML vocabularies, which nothing fetches.
const NAMES = new Set(["http://www.w3.org/2000/svg", "http://www.w3.org/1999/xlink", "http://www.w3.org/1999/xhtml"]);
const external = [];
for (const name of fs.readdirSync(root, { recursive: true }).sort()) {
  if (!/\.(html|css|js|svg)$/.test(name)) continue;
  const text = fs.readFileSync(path.join(root, name), "utf8");
  for (const [url] of text.matchAll(/(?:https?:)?\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s"'()<>]*/gi)) {
    if (!NAMES.has(url)) external.push(`${name}: ${url}`);
  }
}

// Then what the page really asks for while it is played: an address put together by a script is in no file.
const { launch, sleep } = require("./chrome.cjs");
const GAMES = [["#board [data-cell='4']", "#new"], ["label:has(input[value='two'])", "#board [data-cell='0']", "#board [data-cell='4']", "#undo", "#reset"]];

async function watch() {
  const browser = await launch();
  try {
    await Promise.all(GAMES.map(async (clicks) => {
      const page = await browser.open();
      for (const selector of clicks) await page.click(selector).catch(() => {});      // what is not there is for browser.cjs
      await sleep(1000);
      external.push(...page.external.map((url) => `asked for: ${url.slice(0, 200)}`));
      await page.close();
    }));
  } finally { await browser.close(); }
  process.stdout.write(`${JSON.stringify({ external: [...new Set(external)] })}\n`);
}

watch().catch((error) => { process.stderr.write(`${error.stack}\n`); process.exitCode = 2; });
