// Уривок: test/guard.test.ts, код 2 означає відмову хука
  assert.equal(hook(cfgPath, 'Write', { file_path: j('control/thresholds.json'), content: '{}' }).code, 2, 'запис у control заборонено');
  assert.equal(hook(cfgPath, 'Write', { file_path: j('target/.github/ci.yml'), content: 'x' }).code, 2, 'CI-конфіг захищено (5.4)');
  const hid = hook(cfgPath, 'Read', { file_path: j('control/holdout/ref/b.json') });
  assert.equal(hid.code, 2, 'holdout закрито на читання');
  assert.equal(hook(cfgPath, 'Bash', { command: `cat ${j('control/holdout/ref/b.json')}` }).code, 2, 'Bash до control заборонено');
// Не перевірено: пісочниця ОС і мережа під час справжньої спроби обходу.
