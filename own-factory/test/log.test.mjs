import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLog, missingStages, readEvents } from '../lib/log.mjs';

const file = () => join(mkdtempSync(join(tmpdir(), 'log-')), 'run', 'events.jsonl');

test('an event keeps known fields only, also when a whole session object is passed', () => {
  const path = file();
  createLog(path, { run: 'r1', task: 'T1' })({ stage: 'maker', role: 'maker', status: 'DONE', cents: null, result: { text: 'secret' }, note: 'secret' });
  const [event] = readEvents(path);
  assert.match(event.at, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual({ ...event, at: 0 }, { at: 0, run: 'r1', task: 'T1', stage: 'maker', role: 'maker', status: 'DONE', cents: null });
  assert.doesNotMatch(readFileSync(path, 'utf8'), /secret/);
});
test('a stage without an event is named', () => {
  const report = { mode: 'run', candidate: 'd', gates: [{ name: 'boundary' }, { name: 'structure' }] };
  const events = ['admit', 'maker', 'snapshot', 'gate:boundary', 'gate:structure', 'verdict'].map(stage => ({ stage }));
  assert.deepEqual(missingStages(events, report), []);
  assert.deepEqual(missingStages(events.filter(event => event.stage !== 'gate:structure'), report), ['gate:structure']);
  assert.deepEqual(missingStages(events.slice(1), { ...report, mode: 'demo' }), []);
});
