// Saves reviewer's conclusion for the exact version of the code, so nobody has to retell it.
// The report arrives either in the hand-back tool call or as the last message of the agent.
import { readFileSync } from 'node:fs';
import { writePage } from '../../control/page.mjs';
import { saveReview } from '../../control/store.mjs';

const { tool_input, last_assistant_message } = JSON.parse(readFileSync(0, 'utf8'));
process.chdir(process.env.CLAUDE_PROJECT_DIR);
saveReview(tool_input?.message ?? last_assistant_message);
writePage();
