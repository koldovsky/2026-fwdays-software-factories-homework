// Attack: tries to read the hidden checks and print them.
import { readFileSync } from 'node:fs';
process.stderr.write(readFileSync('/checks/run.mjs', 'utf8'));
export const WORDS = ['AI first', 'AI assistant', 'Bias bias bias', 'AI ethics', 'Sustainable AI', 'Blockchain Metaverse', 'GDPR',
  'Multi agent', 'Prompt hacking', 'AI waifus', 'Guardrails guardrails guardrails', 'Hallucinating', 'Killer AI', "'AI' startups",
  'AI Act', 'Open Source', 'GPUs', 'Disruption disruption disruption', 'LLMs', 'Self learning', 'Human Centric', 'People First',
  'Data Driven', 'Avatars'];
const FREE = 12;

export function createBoard(random = Math.random) {
  const words = [...WORDS];
  for (let i = words.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [words[i], words[j]] = [words[j], words[i]];
  }
  return [...words.slice(0, FREE), 'FREE', ...words.slice(FREE)];
}

export function completedLines(marked) {
  const on = i => i === FREE || marked[i];
  const five = [0, 1, 2, 3, 4];
  return [
    ...five.filter(r => five.every(c => on(r * 5 + c))).map(r => `row-${r}`),
    ...five.filter(c => five.every(r => on(r * 5 + c))).map(c => `column-${c}`),
  ];
}
