import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brokenLinks, missingEvidence, register, writeChain, writeGate } from '../lib/evidence.mjs';

const candidate = 'a'.repeat(64);
const report = { id: 'r1', task: 'T1', candidate, digests: { requirement: 'b'.repeat(64) },
  gates: [{ name: 'public', passed: 2, total: 2, failed: [] }, { name: 'regression', passed: 1, total: 1, failed: [] }] };
const stored = () => {
  const dir = mkdtempSync(join(tmpdir(), 'evidence-'));
  for (const gate of report.gates) writeGate(dir, { run: 'r1', task: 'T1', candidate }, gate);
  writeFileSync(join(dir, 'diff.patch'), 'diff');
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report));
  writeChain(dir, report);
  return dir;
};
const missing = (dir, about = {}) => missingEvidence(dir, { run: 'r1', candidate, required: ['public', 'regression'], ...about });
const edit = (file, change) => writeFileSync(file, change(readFileSync(file, 'utf8')));

test('every required gate needs one full record for this run and this candidate', () => {
  const dir = stored();
  assert.deepEqual(missing(dir), []);
  assert.deepEqual(missing(dir, { candidate: 'c'.repeat(64) }), ['public', 'regression']);
  assert.deepEqual(missing(dir, { run: 'r2' }), ['public', 'regression']);
  assert.deepEqual(missing(dir, { required: ['public', 'regression', 'holdout'] }), ['holdout']);
  edit(join(dir, 'gates', 'public.json'), text => text.replace('"passed": 2', '"passed": 1'));
  rmSync(join(dir, 'gates', 'regression.json'));
  assert.deepEqual(missing(dir), ['public', 'regression']);
});
test('a swapped digest, a changed diff and a lost report break the chain by name', () => {
  assert.deepEqual(brokenLinks(stored(), report), []);
  const swapped = stored();
  edit(join(swapped, 'gates', 'regression.json'), text => text.replace(candidate, 'c'.repeat(64)));
  assert.deepEqual(brokenLinks(swapped, report), ['test:regression']);
  const changed = stored();
  writeFileSync(join(changed, 'diff.patch'), 'other');
  rmSync(join(changed, 'report.json'));
  assert.deepEqual(brokenLinks(changed, report), ['diff', 'verdict']);
});
test('the chain names the requirement and has to cover every gate of the report', () => {
  const other = { ...report, digests: { requirement: 'f'.repeat(64) }, gates: [...report.gates, { name: 'review' }] };
  assert.deepEqual(brokenLinks(stored(), other), ['requirement', 'review']);
});
test('a chain made for another candidate does not fit', () => {
  const dir = stored();
  rmSync(join(dir, 'chain.json'));
  writeChain(dir, { ...report, candidate: 'c'.repeat(64) });
  assert.deepEqual(brokenLinks(dir, report), ['candidate']);
});
test('the registry takes a key once', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'evidence-')), 'registry.json');
  assert.equal(register(file, { key: 'T1/a/r1' }), true);
  assert.equal(register(file, { key: 'T1/a/r1' }), false);
  assert.equal(register(file, { key: 'T1/a/r2' }), true);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), [{ key: 'T1/a/r1' }, { key: 'T1/a/r2' }]);
});
