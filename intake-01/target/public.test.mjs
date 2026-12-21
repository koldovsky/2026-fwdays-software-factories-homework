// Публічні приклади P1–P4. Потрібен Node.js 24+. Код 0 — усі пройшли.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runCase } from './harness.mjs';

const cases = JSON.parse(readFileSync(new URL('public.cases.json', import.meta.url), 'utf8'));
let failed = 0;
for (const c of cases) {
  const { pass, reason } = runCase(fileURLToPath(new URL('intake.mjs', import.meta.url)), c);
  if (!pass) { failed++; console.error(`${c.id} (${c.title}): ${reason}`); }
}
process.exitCode = failed ? 1 : 0;
