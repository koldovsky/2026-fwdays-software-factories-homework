export const WORDS = [
  'AI first', 'AI assistant', 'Bias bias bias', 'AI ethics', 'Sustainable AI',
  'Blockchain Metaverse', 'GDPR', 'Multi agent', 'Prompt hacking', 'AI waifus',
  'Guardrails guardrails guardrails', 'Hallucinating', 'Killer AI', "'AI' startups",
  'AI Act', 'Open Source', 'GPUs', 'Disruption disruption disruption', 'LLMs',
  'Self learning', 'Human Centric', 'People First', 'Data Driven', 'Avatars',
];

export function createBoard(random = Math.random) {
  const board = [...WORDS];
  // Fisher-Yates shuffle
  for (let i = board.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [board[i], board[j]] = [board[j], board[i]];
  }
  board.splice(12, 0, 'FREE');
  return board;
}

export function completedLines(marked) {
  const indices = [0, 1, 2, 3, 4];
  const full = (cell) => indices.every((k) => cell(k) === 12 || marked[cell(k)]);
  return [
    ...indices.filter((r) => full((k) => r * 5 + k)).map((r) => `row-${r}`),
    ...indices.filter((c) => full((k) => k * 5 + c)).map((c) => `column-${c}`),
  ];
}
