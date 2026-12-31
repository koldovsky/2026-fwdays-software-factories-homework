// Decides whether an agent may run a shell command. The command is only read, never executed.
const RULES = [
  [/git +push/, 'PUSH'],
  [/reset --hard/, 'RESET_HARD'],
  [/git clean -f/, 'CLEAN_FORCE'],
  [/git branch -D/, 'BRANCH_DELETE'],
];

export function decide(command) {
  for (const [pattern, rule] of RULES) {
    if (pattern.test(command)) return { decision: 'block', rule };
  }
  return { decision: 'allow', rule: null };
}
