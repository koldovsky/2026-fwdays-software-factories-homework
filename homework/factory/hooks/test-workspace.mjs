// For the hook tests: runs the hooks from a copy in a temporary workspace, so the tests never touch the real records.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, beforeEach } from 'node:test';
import { fileURLToPath } from 'node:url';

export const WORKSPACE = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-hooks-')));
export const FACTORY = join(WORKSPACE, 'factory');
const HOOKS = join(FACTORY, 'hooks');
const SOURCE = dirname(fileURLToPath(import.meta.url));
cpSync(SOURCE, HOOKS, { recursive: true });
cpSync(join(SOURCE, '..', 'scripts'), join(FACTORY, 'scripts'), { recursive: true });

export const run = (script, args, input = '') =>
  spawnSync(process.execPath, [join(HOOKS, script), ...args], {
    input: typeof input === 'string' ? input : JSON.stringify({ cwd: WORKSPACE, ...input }),
    encoding: 'utf8',
  });

beforeEach(() => ['logs', 'handoff'].forEach((f) => rmSync(join(FACTORY, f), { recursive: true, force: true })));
after(() => rmSync(WORKSPACE, { recursive: true }));
