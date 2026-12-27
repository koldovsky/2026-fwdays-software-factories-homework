// Уривки: src/core/verdict.ts, test/core.test.ts, test/contexts-v2.test.ts, test/driver-v43.test.ts
  if (expectedGates.length === 0) return 'NOT_EARNED';
  return expectedGates.every((g) => passed.has(g)) ? 'ACCEPTED' : 'NOT_EARNED';
// перша відмова зупиняє решту
  assert.equal(r.verdict, 'REJECTED');
  assert.equal(r.results[2]!.status, 'NEVER_RAN');
// погоджений каталог змінили: дозвіл не діє
  ['змінений каталог', { ...ok, catalogSha256: 'ab'.repeat(32) }, /catalogSha256/],
// дозвіл на інший коміт: випуск стоїть
  f.deps.approvedGitSha = async () => 'other';
  const r = await drive(runDir, f);
  assert.equal(r.stage, 'RELEASE_REVIEW'); assert.match(r.waitingFor ?? '', /other.*m0/);
