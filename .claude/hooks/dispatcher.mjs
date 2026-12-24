// PreToolUse guard for the session that runs /factory. Everything not listed here is denied.
// It starts with /factory and stays until the session ends or /clear.
// Only exit code 2 blocks a tool call, so every unexpected error must also end in exit 2.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const agents = ['builder', 'reviewer'];
const commands = [
  'git diff -- target/parse.mjs',
  'node factory.mjs reset',
  'node factory.mjs check'
];

function deny(reason) {
  console.error(`Denied: ${reason}`);
  process.exit(2);
}

try {
  const { tool_name, tool_input, agent_id, agent_type } = JSON.parse(readFileSync(0, 'utf8'));
  if (agent_id && agents.includes(agent_type)) process.exit(0); // builder and reviewer have their own hooks

  if (tool_name === 'Agent') {
    if (!agents.includes(tool_input.subagent_type)) deny(`agent ${tool_input.subagent_type}`);
    if (existsSync(join(process.env.CLAUDE_PROJECT_DIR, 'STOP'))) deny('the STOP file exists, no agent may start');
  } else if (tool_name === 'Bash' || tool_name === 'PowerShell') {
    if (!commands.includes(tool_input.command.trim())) {
      deny(`this command. The factory may run only, exactly as written:\n${commands.join('\n')}`);
    }
  } else {
    deny(`${tool_name} is not available while the factory runs. For other work, use /clear or a new session`);
  }
} catch (error) {
  deny(`cannot verify the request (${error.message})`);
}
