// PreToolUse hook: once a task has failed 5 times, stops the role until the human has answered.
// Reading stays possible, so that the role can write a useful report. Any error blocks.
import { load, reached } from './attempts-state.mjs';
import { block, readInput } from './shared.mjs';

let input;
try {
  input = readInput();
  const tasks = reached(load());
  if (tasks.length) {
    const list = tasks.map((t) => `${t.task} (${t.failures})`).join('; ');
    block('attempt-limit', input, `the limit of 5 failed attempts is reached: ${list}. Stop now and end with a report for the human: the task, what was tried, and the last error. Only the human can allow more attempts.`);
  }
} catch (error) {
  block('attempt-limit', input, `the check failed (${error.message}).`);
}
