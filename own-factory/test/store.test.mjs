import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanText, takeSnapshot, verifySnapshot, writeOnce } from '../lib/store.mjs';

const temporary = () => mkdtempSync(join(tmpdir(), 'store-'));
const candidate = () => {
  const dir = temporary();
  writeFileSync(join(dir, 'guard.mjs'), 'export const decide = 1;');
  return dir;
};

test('evidence is written once', () => {
  const file = join(temporary(), 'report.json');
  writeOnce(file, { verdict: 'REJECTED' });
  assert.throws(() => writeOnce(file, { verdict: 'ACCEPTED' }), /EEXIST/);
});
test('a stored snapshot matches its report until one byte changes', () => {
  const run = temporary();
  const { digest } = takeSnapshot(candidate(), run);
  assert.deepEqual(verifySnapshot(run, digest), []);
  assert.deepEqual(verifySnapshot(run, 'f'.repeat(64)), ['snapshot', 'manifest.json']);
  chmodSync(join(run, 'snapshot', 'guard.mjs'), 0o644);
  writeFileSync(join(run, 'snapshot', 'guard.mjs'), 'export const decide = 2;');
  assert.deepEqual(verifySnapshot(run, digest), ['snapshot']);
});
test('a link added to a stored snapshot is a mismatch', () => {
  const run = temporary();
  const { digest } = takeSnapshot(candidate(), run);
  symlinkSync('/etc/hosts', join(run, 'snapshot', 'link.mjs'));
  assert.deepEqual(verifySnapshot(run, digest), ['snapshot']);
});
test('the scan finds private data and names the kind, not the value', () => {
  const user = ['', 'Users', 'someone', 'dev'].join('/');
  const mail = ['someone', 'example.com'].join('@');
  const token = 'ghp' + '_' + 'a'.repeat(36);
  const canary = 'canary' + '-' + 'ab'.repeat(12);
  const holdout = ['git "odd" case'];
  assert.deepEqual(scanText(`x ${user}`, holdout), ['home path']);
  assert.deepEqual(scanText(`x ${mail}`, holdout), ['e-mail']);
  assert.deepEqual(scanText(`x ${token}`, holdout), ['token']);
  assert.deepEqual(scanText(`x ${canary}`, holdout), ['canary']);
  assert.deepEqual(scanText('run git "odd" case now', holdout), ['holdout']);
  assert.deepEqual(scanText(JSON.stringify({ input: holdout[0] }), holdout), ['holdout']);
  assert.deepEqual(scanText('12+a@users.noreply.github.com node:24-alpine@sha256:00', holdout), []);
});
