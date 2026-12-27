// Runs the project's OpenSpec with its usage data turned off. From homework/:
//   node factory/scripts/openspec.mjs <list|show|validate|status|instructions|change|spec|archive> [options]
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { APP, WORKSPACE } from './gate-lib.mjs';

// Leaves out the commands that install, update or change settings outside the workspace.
const ALLOWED = ['list', 'show', 'validate', 'status', 'instructions', 'change', 'spec', 'archive', '--help', '--version'];
const args = process.argv.slice(2);
if (!ALLOWED.includes(args[0])) {
  process.stderr.write(`Use one of: ${ALLOWED.join(', ')}\n`);
  process.exit(64);
}
const manifest = join(WORKSPACE, APP, 'node_modules', '@fission-ai', 'openspec', 'package.json');
const { bin } = JSON.parse(readFileSync(manifest, 'utf8'));
const script = join(dirname(manifest), typeof bin === 'string' ? bin : bin.openspec);
const result = spawnSync(process.execPath, [script, ...args], { cwd: WORKSPACE, stdio: 'inherit', env: { ...process.env, OPENSPEC_TELEMETRY: '0', DO_NOT_TRACK: '1' } });
process.exit(result.status ?? 1);
