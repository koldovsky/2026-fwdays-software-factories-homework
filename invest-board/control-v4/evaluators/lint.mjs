import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const candidateDir = process.env.FACTORY_CANDIDATE_DIR;
const outputDir = process.env.FACTORY_OUTPUT_DIR;

if (!candidateDir) {
  console.log(JSON.stringify({
    status: 'failed',
    cases: [{ id: 'eslint', status: 'failed', details: 'FACTORY_CANDIDATE_DIR is not set' }]
  }));
  process.exit(1);
}

const eslintBin = path.join(candidateDir, 'node_modules', 'eslint', 'bin', 'eslint.js');
const result = spawnSync(process.execPath, [eslintBin, 'src'], {
  cwd: candidateDir,
  encoding: 'utf8',
  timeout: 45000
});

const passed = result.status === 0;
if (outputDir) {
  await fs.writeFile(
    path.join(outputDir, 'eslint-output.txt'),
    `exit=${result.status}\n${result.stdout ?? ''}\n${result.stderr ?? ''}`,
    'utf8'
  );
}

const report = {
  status: passed ? 'passed' : 'failed',
  cases: [
    passed
      ? { id: 'eslint', status: 'passed' }
      : { id: 'eslint', status: 'failed', details: (result.stdout || result.stderr || 'ESLint failed').slice(0, 1000) }
  ],
  ...(outputDir ? { artifacts: ['eslint-output.txt'] } : {})
};
console.log(JSON.stringify(report));
process.exit(passed ? 0 : 1);
