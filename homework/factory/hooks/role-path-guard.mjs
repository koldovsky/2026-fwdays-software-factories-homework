// PreToolUse hook: limits which files a factory role can change with file tools.
// Usage: node role-path-guard.mjs <role>   (hook input arrives as JSON on stdin)
// Exit 0 = no objection, exit 2 = blocked. Any doubt or error blocks.
// It does not cover shell commands: see "Roles" in factory/AGENTS.md.
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { WORKSPACE, block as blockCall, readInput } from './shared.mjs';

// Paths are relative to homework/, in lower case. A trailing "/" means a folder.
const RULES = {
  'po-agent': {
    allow: ['factory/stories/', 'factory/decisions/'],
    deny: [],
  },
  'architect-agent': {
    allow: ['factory/', 'alerts-statistic/', 'openspec/'],
    deny: [
      'factory/stories/', 'factory/handoff/', 'factory/hooks/', 'factory/scripts/', 'factory/gates/',
      'factory/reviews/fe-checker/', 'factory/logs/actions/', 'factory/logs/attempts/', 'factory/logs/mutation-state/',
    ],
  },
  'fe-maker': {
    allow: ['alerts-statistic/', 'factory/logs/'],
    deny: ['factory/logs/actions/', 'factory/logs/attempts/', 'factory/logs/mutation-state/', 'factory/logs/failures.md'],
  },
};

let input;
const block = (reason) => blockCall('role-path-guard', input, reason);

// Resolves links in the part of the path that already exists.
function realPath(path) {
  if (existsSync(path)) return realpathSync.native(path);
  const parent = dirname(path);
  return parent === path ? path : join(realPath(parent), basename(path));
}

try {
  const role = process.argv[2];
  const rules = Object.hasOwn(RULES, role ?? '') ? RULES[role] : null;
  if (!rules) block(`unknown role "${role}".`);

  input = readInput();
  const target = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  if (typeof target !== 'string' || target === '') block('the call names no file.');

  const path = relative(WORKSPACE, realPath(resolve(input.cwd ?? WORKSPACE, target)))
    .replaceAll('\\', '/')
    .toLowerCase();

  const matches = (rule) => (rule.endsWith('/') ? path.startsWith(rule) : path === rule);
  if (!rules.allow.some(matches) || rules.deny.some(matches)) {
    block(`${role} may not change "${path}". Report this to whoever gave you the task; do not get around it with a shell command.`);
  }
} catch (error) {
  block(`the check failed (${error.message}).`);
}
