// Used only by Stryker. It repeats the settings of Angular's own Vitest setup for the files that
// "ng test --dump-virtual-files" writes. That option is undocumented, so check this after an Angular update.
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const { version } = JSON.parse(readFileSync(new URL('./node_modules/@angular/build/package.json', import.meta.url), 'utf8'));

export default defineConfig({
  test: {
    root: `.angular/cache/${version}/alerts-statistic/unit-test/output-files`,
    include: ['spec-*.js'],
    setupFiles: ['vitest-mock-patch.js', 'init-testbed.js'],
    sequence: { setupFiles: 'list' },
    environment: 'jsdom',
    globals: true,
    isolate: false,
  },
});
