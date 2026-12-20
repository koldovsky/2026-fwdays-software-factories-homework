import { defineConfig } from '@playwright/test';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: '*.spec.mjs',
  timeout: 10_000,
  retries: 0,
  workers: 1,
  reporter: [['json', { outputFile: resolve(root, 'test-results/e2e.json') }]],
  outputDir: resolve(root, 'test-results/artifacts'),
  use: { baseURL: 'http://127.0.0.1:4173', browserName: 'chromium' },
  webServer: {
    command: 'node e2e/serve.mjs',
    cwd: root,
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    env: { CANDIDATE: resolve(process.env.CANDIDATE ?? 'target'), PORT: '4173' },
  },
});
