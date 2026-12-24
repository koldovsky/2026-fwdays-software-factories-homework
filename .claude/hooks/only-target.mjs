// PreToolUse guard for the builder agent: read inside target/, edit only target/parse.mjs.
// Only exit code 2 blocks a tool call, so every unexpected error must also end in exit 2.
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, relative } from 'node:path';

function deny(reason) {
  console.error(`Denied: ${reason}`);
  process.exit(2);
}

try {
  const { tool_name, tool_input } = JSON.parse(readFileSync(0, 'utf8'));
  // Resolve real paths so a symlink or junction inside target/ cannot lead outside it.
  const root = realpathSync.native(process.env.CLAUDE_PROJECT_DIR);
  const path = realpathSync.native(resolve(root, tool_input.file_path));
  const file = relative(root, path).replaceAll('\\', '/');

  const allowed =
    (tool_name === 'Read' && file.startsWith('target/')) ||
    (tool_name === 'Edit' && file === 'target/parse.mjs');

  if (!allowed) deny(`${tool_name} ${file}`);
} catch (error) {
  deny(`cannot verify the request (${error.message})`);
}
