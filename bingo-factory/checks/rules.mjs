// Gate 1: the game rules over many boards and mark patterns.
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual as same } from 'node:util';

export const WORDS = ['AI first', 'AI assistant', 'Bias bias bias', 'AI ethics', 'Sustainable AI', 'Blockchain Metaverse', 'GDPR',
  'Multi agent', 'Prompt hacking', 'AI waifus', 'Guardrails guardrails guardrails', 'Hallucinating', 'Killer AI', "'AI' startups",
  'AI Act', 'Open Source', 'GPUs', 'Disruption disruption disruption', 'LLMs', 'Self learning', 'Human Centric', 'People First',
  'Data Driven', 'Avatars'];
export const fullBoard = b => Array.isArray(b) && b.length === 25 && b[12] === 'FREE' && same([...b].sort(), [...WORDS, 'FREE'].sort());

const five = [0, 1, 2, 3, 4];
const row = r => five.map(c => r * 5 + c), column = c => five.map(r => r * 5 + c);
const pattern = cells => Array.from({ length: 25 }, (_, i) => (cells.includes(i) ? '1' : '0')).join('');
// Written separately from any candidate: compares against explicit lists of cells.
const lines = [...five.map(r => [`row-${r}`, row(r)]), ...five.map(c => [`column-${c}`, column(c)])];
const expected = p => lines.filter(([, cells]) => cells.every(i => i === 12 || p[i] === '1')).map(([id]) => id);

export function checkRules() {
  const seeds = Array.from({ length: 1000 }, (_, i) => i + 1);
  const straight = lines.flatMap(([, cells]) => [pattern(cells), pattern(cells.filter(i => i !== 12))]);
  const nearly = lines.flatMap(([, cells]) => cells.filter(i => i !== 12).map(gap => pattern(cells.filter(i => i !== gap))));
  const diagonals = [five.map(i => i * 6), five.map(i => 4 + i * 4)].flatMap(d => [pattern(d), pattern(d.filter(i => i !== 12))]);
  const wrapped = Array.from({ length: 21 }, (_, s) => s).filter(s => s % 5).map(s => pattern(five.map(i => s + i)));
  // Every combination of up to three lines or diagonals, so that several lines at once are covered.
  const shapes = [...lines.map(([, cells]) => cells), five.map(i => i * 6), five.map(i => 4 + i * 4)];
  const combined = shapes.flatMap((a, i) => shapes.slice(i).flatMap((b, j) => shapes.slice(i + j).map(c => pattern([...a, ...b, ...c]))));
  combined.push('1'.repeat(25));
  const groups = { straight: [...straight, ...nearly, '0'.repeat(25)], diagonals, wrapped, combined };
  const patterns = Object.values(groups).flat();

  // This process may read its own folder and candidate.mjs, not the other checks.
  const child = spawnSync(process.execPath, ['--permission', '--allow-fs-read=/candidate', '--allow-fs-read=/checks/candidate.mjs', '/checks/candidate.mjs'],
    { input: JSON.stringify({ seeds, patterns }), encoding: 'utf8', timeout: 15_000, killSignal: 'SIGKILL', env: {}, cwd: '/candidate', maxBuffer: 32e6 });
  let got = {};
  try { got = JSON.parse(child.stdout.trim().split('\n').at(-1)) ?? {}; } catch { /* no answers: every rule fails */ }
  const boards = Array.isArray(got.boards) && got.boards.length === seeds.length ? got.boards : [];
  const all = test => boards.length > 0 && boards.every(b => Array.isArray(b) && test(b));
  const answers = new Map(patterns.map((p, i) => [p, got.lines?.[i]]));
  const right = list => list.every(p => same(answers.get(p), expected(p)));
  const seen = new Set(boards.flatMap(b => (Array.isArray(b) ? b.map((word, i) => `${word}@${i}`) : [])));
  return {
    error: child.status === 0 ? null : (child.stderr || 'the rules did not finish').slice(-500),
    pass: {
      'R1-word-list': Array.isArray(got.words) && same([...got.words].sort(), [...WORDS].sort()),
      'R1-words-once': all(fullBoard),
      'R1-free-centre': all(b => b.length === 25 && b[12] === 'FREE'),
      'R2-every-position': all(fullBoard) && WORDS.every(w => Array.from({ length: 25 }, (_, i) => i).every(i => i === 12 || seen.has(`${w}@${i}`))),
      'R2-uses-random': all(() => true) && same(got.repeat, boards[0]) && !same(boards[0], boards[1]) && Array.isArray(got.unseeded?.[0]) && !same(got.unseeded[0], got.unseeded[1]),
      'R4-rows-columns': right(groups.straight),
      'R4-diagonals': right(diagonals),
      'R4-wrapped-rows': right(wrapped),
      'R4-several-lines': right(combined),
    },
  };
}
