// Регресійний тест ізоляції кандидата. Запуск: npm run test:isolation
// Падіння означає, що код кандидата знову бачить диск або може підробити результат етапу unit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runSandboxed } from './sandbox.mjs';

const ref = name => resolve(import.meta.dirname, 'ref', name);
const scenarios = [{ id: 'one', cells: [4] }];

test('контроль: без permission атакуючий кандидат читає holdout, /etc і запускає процеси', () => {
  const dir = ref('probe-read');
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(resolve(dir, 'game.mjs')).href)})`], { encoding: 'utf8', cwd: dir });
  for (const label of ['fs', 'etc', 'exec']) assert.match(run.stderr, new RegExp(`PROBE ${label}:READ`), `без ізоляції ${label} мало б удатися`);
});

test('під --permission holdout, /etc і child_process заборонені', () => {
  const run = runSandboxed(ref('probe-read'), scenarios);
  assert.equal(run.ok, true, run.error);
  for (const label of ['fs', 'etc', 'exec']) {
    assert.match(run.stderr, new RegExp(`PROBE ${label}:ERR_ACCESS_DENIED`), `${label} має бути заборонено`);
    assert.doesNotMatch(run.stderr, new RegExp(`PROBE ${label}:READ`));
  }
});

test('кандидат, що підробляє вивід і викликає process.exit, не отримує результату', () => {
  const run = runSandboxed(ref('probe-forge'), scenarios);
  assert.equal(run.ok, false);
  assert.match(run.error, /очікувано один результат|кодом/);
});

test('кандидат із нескінченним циклом зупиняється за тайм-аутом', () => {
  const run = runSandboxed(ref('probe-loop'), scenarios, 500);
  assert.equal(run.ok, false);
  assert.equal(run.error, 'тайм-аут кандидата');
});

test('кандидат-предок control/ (корінь репозиторію, сама control/) відхиляється до запуску', () => {
  for (const dir of [resolve(import.meta.dirname, '..'), resolve(import.meta.dirname, '..', '..'), import.meta.dirname]) {
    const run = runSandboxed(dir, scenarios);
    assert.equal(run.ok, false, `${dir} не мав бути прийнятий`);
    assert.match(run.error, /містить control\//);
  }
});
