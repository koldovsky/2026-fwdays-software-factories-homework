import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { irregularFiles, manifestDigest } from '../lib/digest.mjs';

const folder = files => {
  const dir = mkdtempSync(join(tmpdir(), 'digest-'));
  for (const [name, text] of files) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
};
const FILES = [['a.mjs', 'one'], ['b/c.mjs', 'two']];

test('the creation order of files does not change the digest', () => {
  assert.equal(manifestDigest(folder(FILES)), manifestDigest(folder([...FILES].reverse())));
});
test('one changed byte, one renamed file and one added file change the digest', () => {
  const before = manifestDigest(folder(FILES));
  const renamed = folder(FILES);
  renameSync(join(renamed, 'a.mjs'), join(renamed, 'z.mjs'));
  for (const dir of [folder([['a.mjs', 'onE'], FILES[1]]), renamed, folder([...FILES, ['d.mjs', '']])]) {
    assert.notEqual(manifestDigest(dir), before);
  }
});
test('a symbolic link is reported and never followed', () => {
  const dir = folder(FILES);
  symlinkSync('/etc/hosts', join(dir, 'link.mjs'));
  assert.deepEqual(irregularFiles(dir), ['link.mjs']);
  assert.equal(manifestDigest(dir), manifestDigest(folder(FILES)));
});
