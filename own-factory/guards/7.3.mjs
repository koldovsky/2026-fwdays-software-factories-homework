import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export default {
  title: 'the noise of the check is measured on unchanged code',
  kind: 'observation',
  limit: 'This measures the local evaluator on one machine. There is no CI behind this factory.',
  cases: [
    { name: 'twenty repeats on the control reference', run: async copy => {
      const { exit, codes } = await copy.factory('repeat', join(copy.own, 'control', 'fixed'), '20');
      return { exit, codes, failed: copy.out.match(/(\d+) of 20 repeats failed/)[1] };
    }, expected: { exit: 0, codes: ['OK STABLE'], failed: '0' } },
    { name: 'a version that answers at random', run: async copy => {
      const folder = join(copy.base, 'random');
      mkdirSync(folder);
      writeFileSync(join(folder, 'guard.mjs'), "export const decide = () => Math.random() < 0.5 ? { decision: 'allow', rule: null } : { decision: 'block', rule: 'PUSH' };\n");
      const { exit, codes } = await copy.factory('repeat', folder, '20');
      return { exit, codes, noisy: Number(copy.out.match(/(\d+) of 20 repeats failed/)[1]) > 0 };
    }, expected: { exit: 1, codes: ['BLOCKED UNSTABLE'], noisy: true } },
  ],
};
