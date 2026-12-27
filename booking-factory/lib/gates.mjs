// What must hold before the engine starts an agent, permits or releases anything. Each gate returns or
// throws a Refusal. The callers ask once per action, so a later mechanism adds a line here.
import { ADAPTERS, Refusal, assertFactoryApproved, assertNotStopped, loadControl } from './control.mjs';
import { checkCandidate } from './check.mjs';
import { assertQualified, assertSupported } from './qualify.mjs';

const factoryApproved = ({ root }) => { assertFactoryApproved(root); };

// The only tools a role with untrusted input may hold. Any other tool, or MCP servers that are
// not switched off, can reach private data or the network: a shell does both. Read from the
// arguments that are about to be passed to the CLI.
const OFFLINE_TOOLS = ['Read', 'Edit', 'Write'];
// Every option the launcher uses. Any other one could widen the role without being seen.
const OPTIONS = ['-p', '--output-format', '--tools', '--strict-mcp-config', '--setting-sources', '--settings',
  '--permission-mode', '--allowed-tools', '--disallowed-tools', '--max-budget-usd', '--model', '--no-session-persistence'];
// Settings can add hooks, which run commands, the permission mode can lift every other limit, and
// MCP tools are not restricted by --tools. These values are fixed by the design, not by the
// policy, so they are stated here a second time.
const FIXED_VALUES = {
  '--setting-sources': '',
  '--settings': JSON.stringify({ permissions: { blockReadsOutsideWorkingDirectories: true }, disableAllHooks: true }),
  '--permission-mode': 'dontAsk',
  '--disallowed-tools': 'mcp__*'
};

// The value of an option that is given exactly once with one value, or null. Some options take
// several values, so what follows the value must be a known option or nothing.
function single(args, option) {
  const at = args.indexOf(option);
  if (at === -1 || at !== args.lastIndexOf(option) || typeof args[at + 1] !== 'string') return null;
  return at + 2 === args.length || OPTIONS.includes(args[at + 2]) ? args[at + 1] : null;
}

// No settings of the user or the project, nothing added to the fixed settings, and no write
// allowed outside the editable paths.
function widened(args, editablePaths) {
  const tools = single(args, '--tools');
  const allowed = single(args, '--allowed-tools');
  const writes = editablePaths.map(path => `Edit(./${path})`);
  return tools === null || !tools.split(',').every(tool => OFFLINE_TOOLS.includes(tool)) ||
    allowed === null || !allowed.split(',').every(rule => writes.includes(rule)) ||
    Object.entries(FIXED_VALUES).some(([option, value]) => single(args, option) !== value) ||
    !args.includes('--strict-mcp-config') ||
    args.some(arg => arg.startsWith('-') && !OPTIONS.includes(arg));
}

const qualified = ({ root, control }) => { assertQualified(root, control); };

// No agent may read untrusted input and hold such a tool: whether it could reach private data
// is not left to a label in the policy.
function roles({ control, role, args }) {
  if (control.policy.roles[role].untrustedInput && widened(args, control.policy.editablePaths)) {
    throw new Refusal('ROLE_TOO_POWERFUL', `the ${role} reads untrusted input and would be launched with more than Read, Edit and Write on the editable paths`);
  }
}

const supported = ({ root, control, adapter }) => { assertSupported(root, control, adapter); };

const GATES = {
  // A candidate of another adapter than the default one is judged only with its evidence.
  adapter: [supported],
  rehearsal: [factoryApproved, roles],
  execute: [factoryApproved, roles, qualified],
  release: [factoryApproved, qualified],
  // The permission rests on the page, so the engine that builds and compares it must be approved.
  allow: [factoryApproved]
};

export function runGates(action, context) {
  if (!Object.hasOwn(GATES, action)) throw new Error(`no gates for ${action}`);
  for (const gate of GATES[action]) gate(context);
}

// `check` with a named adapter. The default one needs no gate.
export async function checkAs({ root, source, role, adapter }) {
  if (adapter !== ADAPTERS[0]) {
    assertNotStopped(root);
    runGates('adapter', { root, control: await loadControl(root), adapter });
  }
  return checkCandidate({ root, source, role, adapter });
}
