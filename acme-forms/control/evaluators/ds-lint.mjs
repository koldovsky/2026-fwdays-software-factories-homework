// FORM-01 · ds-lint — static design-system rules. No dependencies, no browser, runs first (cheapest).
// Contract: stdout = exactly one JSON result, stderr = logs, non-zero exit on failure.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const candidate = process.env.FACTORY_CANDIDATE_DIR;
const control = process.env.FACTORY_CONTROL_DIR;
if (!candidate || !control) throw new Error('FACTORY_CANDIDATE_DIR and FACTORY_CONTROL_DIR are required');

const REQUIRED = ['index.html', 'styles.css', 'form.js', 'validation.mjs', 'tokens.css'];
const read = name => {
  const file = path.join(candidate, name);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
};
const files = Object.fromEntries(REQUIRED.map(name => [name, read(name)]));
const missing = REQUIRED.filter(name => files[name] === null);
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const stripCssComments = css => css.replace(/\/\*[\s\S]*?\*\//g, '');

const cases = [];
const record = (id, problems) => cases.push(problems.length
  ? { id, status: 'failed', details: problems.slice(0, 20).join('\n') }
  : { id, status: 'passed' });

// Nothing to lint is not a pass.
const needs = names => names.filter(n => files[n] === null).map(n => `missing required file: ${n}`);

// 1. tokens.css must be byte-identical to the reviewed copy in control.
{
  const expected = fs.readFileSync(path.join(control, 'fixtures/tokens.css'), 'utf8');
  const problems = needs(['tokens.css']);
  if (!problems.length && sha(files['tokens.css']) !== sha(expected)) problems.push('tokens.css differs from the reviewed tokens (fixtures/tokens.css)');
  record('tokens-unchanged', problems);
}

// 2. No raw colours outside tokens.css: hex, rgb()/hsl() and friends, in CSS, HTML and JS.
{
  const problems = needs(['styles.css', 'index.html', 'form.js']);
  const colour = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/g;
  for (const name of ['styles.css', 'index.html', 'form.js', 'validation.mjs']) {
    if (files[name] === null) continue;
    const text = name.endsWith('.css') ? stripCssComments(files[name]) : files[name];
    text.split('\n').forEach((line, i) => {
      // allow '#' id selectors / fragment links: only flag hex that sits in a value position
      for (const m of line.matchAll(colour)) {
        const before = line.slice(0, m.index);
        const isSelector = m[0].startsWith('#') && name.endsWith('.css') && !before.includes(':');
        const isHtmlId = m[0].startsWith('#') && !name.endsWith('.css') && /(?:href|querySelector|getElementById|closest|matches)\W*\(?\s*['"`]?$/.test(before);
        if (!isSelector && !isHtmlId) problems.push(`${name}:${i + 1} raw colour ${m[0]}`);
      }
    });
  }
  // font-size must come from tokens too
  if (files['styles.css'] !== null) {
    stripCssComments(files['styles.css']).split('\n').forEach((line, i) => {
      const m = line.match(/font-size\s*:\s*([^;]+)/);
      if (m && !/var\(--font-size-/.test(m[1])) problems.push(`styles.css:${i + 1} font-size not from tokens: ${m[1].trim()}`);
    });
  }
  record('no-raw-colors', problems);
}

// 3. Spacing (margin, padding, gap, inset) in px must be multiples of 4.
{
  const problems = needs(['styles.css']);
  if (files['styles.css'] !== null) {
    const prop = /(?:^|[;{\s])((?:margin|padding|gap|row-gap|column-gap|inset|top|right|bottom|left)(?:-[a-z-]+)?)\s*:\s*([^;}]+)/g;
    stripCssComments(files['styles.css']).split('\n').forEach((line, i) => {
      for (const m of line.matchAll(prop)) {
        for (const px of m[2].matchAll(/(-?\d*\.?\d+)px/g)) {
          const value = Number(px[1]);
          if (value % 4 !== 0) problems.push(`styles.css:${i + 1} ${m[1]}: ${px[0]} is not on the 4px grid`);
        }
      }
    });
  }
  record('spacing-grid', problems);
}

// 4. No inline styles.
{
  const problems = needs(['index.html', 'form.js']);
  if (files['index.html'] !== null && /\sstyle\s*=/.test(files['index.html'])) problems.push('index.html uses a style="" attribute');
  if (files['index.html'] !== null && /<style[\s>]/i.test(files['index.html'])) problems.push('index.html contains a <style> block');
  for (const name of ['form.js', 'validation.mjs']) {
    if (files[name] !== null && /\.style\.|\.setAttribute\(\s*['"]style['"]|\.cssText/.test(files[name])) problems.push(`${name} sets inline styles`);
  }
  record('no-inline-styles', problems);
}

// 5. No external resources or network APIs.
{
  const problems = needs(['index.html', 'styles.css', 'form.js', 'validation.mjs']);
  const external = /(?:https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}/i;
  const network = /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\b/;
  for (const name of ['index.html', 'styles.css', 'form.js', 'validation.mjs']) {
    if (files[name] === null) continue;
    files[name].split('\n').forEach((line, i) => {
      if (external.test(line) && !/xmlns|w3\.org\/2000\/svg/.test(line)) problems.push(`${name}:${i + 1} external URL`);
      if (name !== 'styles.css' && network.test(line)) problems.push(`${name}:${i + 1} network API`);
    });
  }
  if (files['index.html'] !== null && /<form[^>]*\saction\s*=\s*['"]?(?!#)[^\s'">]+/i.test(files['index.html'])) problems.push('form has an action target');
  record('no-external-resources', problems);
}

if (missing.length) console.error(`missing files: ${missing.join(', ')}`);
const status = cases.every(c => c.status === 'passed') ? 'passed' : 'failed';
console.log(JSON.stringify({ status, cases }));
process.exitCode = status === 'passed' ? 0 : 1;
