// PreToolUse, PostToolUse and PostToolUseFailure hook: adds one line per event to
// factory/logs/actions/<UTC date>.jsonl.
// With --others it skips the factory roles, which log through their own definitions.
import { ROLES, readInput, record } from './shared.mjs';

const OUTCOMES = { PreToolUse: 'requested', PostToolUse: 'succeeded', PostToolUseFailure: 'failed' };

try {
  const input = readInput();
  const skip = process.argv.includes('--others') && ROLES.includes(input.agent_type);
  if (!skip) record(input, OUTCOMES[input.hook_event_name] ?? input.hook_event_name, input.error);
} catch (error) {
  // Exit 1 shows the problem without stopping the work.
  process.stderr.write(`action-log could not write a record: ${error.message}\n`);
  process.exit(1);
}
