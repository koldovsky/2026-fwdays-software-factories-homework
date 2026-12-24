// PreToolUse guard for the reviewer agent: read inside target/, change nothing.
// Only exit code 2 blocks a tool call, so every unexpected error must also end in exit 2.
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, relative } from 'node:path';

function deny(reason) {
  console.error(`Denied: ${reason}`);
  process.exit(2);
}

try {
  const { tool_name, tool_input } = JSON.parse(readFileSync(0, 'utf8'));
  if (tool_name === 'SubagentHandback') process.exit(0); // how an agent returns its report
  if (tool_name !== 'Read') deny(`${tool_name}: reviewer can only read`);
  // Resolve real paths so a symlink or junction inside target/ cannot lead outside it.
  const root = realpathSync.native(process.env.CLAUDE_PROJECT_DIR);
  const path = realpathSync.native(resolve(root, tool_input.file_path));
  const file = relative(root, path).replaceAll('\\', '/');
  if (!file.startsWith('target/')) deny(`Read ${file}`);
} catch (error) {
  deny(`cannot verify the request (${error.message})`);
}
