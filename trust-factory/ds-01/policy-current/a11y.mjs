// DS-01 design check: axe-core WCAG 2.2 AA scan, horizontal overflow and field labels,
// on a running build. Usage: node tests/design/a11y.mjs <base-url> <spec.json> <out-dir>
// Exit 0 only when every route and viewport is clean. Writes <out-dir>/report.json and screenshots.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const [base, specPath, out] = process.argv.slice(2);
const spec = JSON.parse(readFileSync(specPath, 'utf8'));
mkdirSync(out, { recursive: true });

async function launch() {
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch {
    return chromium.launch();
  }
}

const browser = await launch();
const results = [];
for (const route of spec.routes) {
  for (const width of spec.viewports) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.route((u) => !u.href.startsWith(base), (r) => r.abort());
    await page.goto(base + route, { waitUntil: 'networkidle' }).catch(() => {});
    await page.waitForTimeout(1500);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const axe = await new AxeBuilder({ page }).withTags(spec.axe_tags).analyze();
    const blocking = axe.violations
      .filter((v) => spec.fail_impacts.includes(v.impact))
      .map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, targets: v.nodes.slice(0, 5).map((n) => n.target.join(' ')) }));
    const unlabeled = [];
    for (const sel of spec.form_fields ?? []) {
      const el = page.locator(sel).first();
      if ((await el.count()) === 0) unlabeled.push(`${sel}: missing`);
      else {
        const labels = await el.evaluate((e) => (e.labels ? e.labels.length : 0) + (e.getAttribute('aria-labelledby') ? 1 : 0));
        if (labels === 0) unlabeled.push(`${sel}: no associated label`);
      }
    }
    const shot = `${route.replace(/\W+/g, '_') || 'home'}-${width}.png`;
    await page.screenshot({ path: join(out, shot), fullPage: false });
    const pass = blocking.length === 0 && overflow <= spec.max_horizontal_overflow_px && unlabeled.length === 0;
    results.push({ route, width, pass, overflow, blocking, unlabeled, screenshot: shot });
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${route} @${width}px  axe-blocking=${blocking.length} overflow=${overflow}px unlabeled=${unlabeled.length}`);
    for (const b of blocking) console.log(`      ${b.impact} ${b.id} x${b.nodes}`);
    for (const u of unlabeled) console.log(`      label ${u}`);
    await context.close();
  }
}
await browser.close();
const pass = results.every((r) => r.pass);
writeFileSync(join(out, 'report.json'), JSON.stringify({ id: spec.id, sha: process.env.TF_SHA || null, base, pass, passed: results.filter((r) => r.pass).length, total: results.length, results }, null, 2) + '\n');
console.log(`${spec.id}: ${pass ? 'PASS' : 'FAIL'} ${results.filter((r) => r.pass).length}/${results.length}`);
process.exit(pass ? 0 : 1);
