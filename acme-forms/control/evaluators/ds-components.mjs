// FORM-01 · ds-components — the form must be assembled from Acme UI components.
// Static, no dependencies, no browser. Runs right after ds-lint, before any behaviour check.
// The registry and stylesheet are read from the reviewed copy in control/fixtures, never from the candidate.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const candidate = process.env.FACTORY_CANDIDATE_DIR;
const control = process.env.FACTORY_CONTROL_DIR;
if (!candidate || !control) throw new Error('FACTORY_CANDIDATE_DIR and FACTORY_CONTROL_DIR are required');

const fixture = name => fs.readFileSync(path.join(control, 'fixtures/acme-ui', name), 'utf8');
const registry = JSON.parse(fixture('registry.json'));
const allowedProps = new Set(registry.layoutPolicy.allowedProperties);
const registryClasses = new Set(registry.components.flatMap(c => c.classes));
const read = rel => { const f = path.join(candidate, rel); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null; };
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const html = read('index.html');
const css = read('styles.css');

const cases = [];
const record = (id, problems) => cases.push(problems.length
  ? { id, status: 'failed', details: problems.slice(0, 25).join('\n') }
  : { id, status: 'passed' });

// --- tiny tolerant HTML helpers (the candidate is plain static HTML) ---
const tags = html === null ? [] : [...html.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)(\s[^<>]*?)?\/?>/g)].map(m => ({
  name: m[1].toLowerCase(),
  attrs: Object.fromEntries([...(m[2] ?? '').matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)]
    .map(a => [a[1].toLowerCase(), a[2] ?? a[3] ?? a[4] ?? ''])),
}));
const classesOf = t => (t?.attrs.class ?? '').split(/\s+/).filter(Boolean);
const byId = id => tags.find(t => t.attrs.id === id);
const labelFor = id => tags.find(t => t.name === 'label' && t.attrs.for === id);

// --- css helpers ---
const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '');
function cssRules(text) {
  const rules = [];
  const body = stripComments(text);
  // flatten one level of @media; @font-face / @import / other at-rules are reported separately
  for (const m of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) rules.push({ selector: m[1].trim(), block: m[2] });
  return rules;
}

// 1. Library unchanged and linked
{
  const problems = [];
  for (const name of ['components.css', 'registry.json']) {
    const actual = read(`acme-ui/${name}`);
    if (actual === null) problems.push(`missing acme-ui/${name}`);
    else if (sha(actual) !== sha(fixture(name))) problems.push(`acme-ui/${name} differs from the reviewed Acme UI ${registry.version}`);
  }
  if (html === null) problems.push('missing index.html');
  else {
    const links = tags.filter(t => t.name === 'link' && /stylesheet/i.test(t.attrs.rel ?? '')).map(t => t.attrs.href);
    const order = ['tokens.css', 'acme-ui/components.css', 'styles.css'].map(h => links.indexOf(h));
    if (order.some(i => i < 0)) problems.push(`index.html must link tokens.css, acme-ui/components.css and styles.css (found: ${links.join(', ') || 'none'})`);
    else if (!(order[0] < order[1] && order[1] < order[2])) problems.push('stylesheets must be linked in the order tokens.css, acme-ui/components.css, styles.css');
  }
  record('library-unchanged', problems);
}

// 2. styles.css only arranges components
{
  const problems = [];
  if (css === null) problems.push('missing styles.css');
  else {
    const clean = stripComments(css);
    for (const at of clean.matchAll(/@(font-face|import|keyframes|layer|property)\b/g)) problems.push(`styles.css: @${at[1]} is owned by the library`);
    for (const { selector, block } of cssRules(clean)) {
      if (/::?(before|after|placeholder|marker|selection|first-letter|first-line|backdrop)\b/.test(selector)) problems.push(`styles.css: pseudo-element in "${selector}"`);
      for (const decl of block.split(';').map(d => d.trim()).filter(Boolean)) {
        const prop = decl.split(':')[0].trim().toLowerCase();
        if (prop.startsWith('--')) { problems.push(`styles.css: custom property ${prop} in "${selector}"`); continue; }
        if (!allowedProps.has(prop)) problems.push(`styles.css: "${prop}" in "${selector}" is not a layout property`);
      }
    }
  }
  record('layout-only-css', problems);
}

// 3. Required components on the required elements
{
  const problems = [];
  if (html === null) problems.push('missing index.html');
  else {
    const need = (what, tag, cls) => {
      if (!tag) return problems.push(`${what}: element not found`);
      const have = classesOf(tag);
      for (const c of [].concat(cls)) if (!have.includes(c)) problems.push(`${what}: expected class ${c}, has "${have.join(' ')}"`);
    };
    need('body', tags.find(t => t.name === 'body'), 'acme-root');
    need('#title', byId('title'), 'acme-title');
    need('#payment-methods', byId('payment-methods'), 'acme-methods');
    need('#payment-chips', byId('payment-chips'), 'acme-chips');
    const chips = tags.filter(t => classesOf(t).includes('acme-chip')).length;
    if (chips !== 4) problems.push(`expected 4 acme-chip elements, found ${chips}`);
    for (const id of ['name', 'card-number', 'cvc']) {
      need(`#${id}`, byId(id), 'acme-input');
      need(`label[for=${id}]`, labelFor(id), 'acme-field__label');
      need(`#${id}-error`, byId(`${id}-error`), 'acme-field__error');
    }
    for (const id of ['exp-month', 'exp-year']) need(`#${id}`, byId(id), ['acme-input', 'acme-select__control']);
    need('label[for=exp-month]', labelFor('exp-month'), 'acme-field__label');
    need('#expiry-error', byId('expiry-error'), 'acme-field__error');
    const wrappers = tags.filter(t => classesOf(t).includes('acme-select')).length;
    if (wrappers < 2) problems.push(`expected an acme-select wrapper around each select, found ${wrappers}`);
    need('#submit', byId('submit'), 'acme-button');
    need('#status', byId('status'), 'acme-status');
    const fields = tags.filter(t => classesOf(t).includes('acme-field')).length;
    if (fields < 4) problems.push(`expected 4 acme-field wrappers, found ${fields}`);
  }
  record('required-components', problems);
}

// 4. Every class is a registry class or a layout class defined in styles.css
{
  const problems = [];
  if (html === null) problems.push('missing index.html');
  else {
    const own = new Set(css === null ? [] : [...stripComments(css).matchAll(/\.([a-zA-Z_][-a-zA-Z0-9_]*)/g)].map(m => m[1]));
    for (const t of tags) for (const c of classesOf(t)) {
      if (registryClasses.has(c)) continue;
      if (c.startsWith('acme-')) problems.push(`class ${c} is not in Acme UI ${registry.version}`);
      else if (!own.has(c)) problems.push(`class ${c} is neither an Acme UI class nor defined in styles.css`);
    }
  }
  record('known-classes', [...new Set(problems)]);
}

const status = cases.every(c => c.status === 'passed') ? 'passed' : 'failed';
console.log(JSON.stringify({ status, cases }));
process.exitCode = status === 'passed' ? 0 : 1;
