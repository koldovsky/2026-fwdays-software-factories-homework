#!/usr/bin/env node
// Whatever the app's files would load from another host. Prints {"external": [...]}, which must be empty.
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
process.stdout.write(`${JSON.stringify({ external })}\n`);
