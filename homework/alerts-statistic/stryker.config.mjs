// Mutation testing. Start it with: node factory/scripts/mutation.mjs US-<number> (from homework/).
// Stryker does not support Angular's Vitest builder directly. So Angular builds the mutated tests first,
// and Stryker runs the built files. See factory/decisions/0008-angular-project-and-stryker.md.
export default {
  testRunner: 'vitest',
  buildCommand: 'npx --no -- ng test --dump-virtual-files --watch=false',
  // Processes, not threads: some tests change the time zone, which has no effect in a thread.
  vitest: { configFile: 'vitest.stryker.config.mjs', related: false, pool: 'forks' },
  mutate: ['src/**/*.ts', '!src/**/*.spec.ts', '!src/main.ts', '!src/app/app.config.ts', '!src/app/app.routes.ts'],
  ignorers: ['angular'],
  ignorePatterns: ['/dist', '/reports', '/coverage', '/.angular', '/.vscode'],
  reporters: ['clear-text', 'json'],
  jsonReporter: { fileName: 'reports/mutation.json' },
  clearTextReporter: { allowColor: false, logTests: false },
  thresholds: { high: 80, low: 60, break: null },
  concurrency: 4,
};
