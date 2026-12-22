// Runs the candidate's rules. It gets inputs only: expected answers stay in the parent process.
import { readFileSync } from 'node:fs';
const { seeds, patterns } = JSON.parse(readFileSync(0, 'utf8'));
const { WORDS, completedLines, createBoard } = await import('/candidate/bingo.mjs');

function seeded(a) { // mulberry32: the same boards in every run
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const attempt = f => { try { return f(); } catch (error) { return { threw: String(error?.message).slice(0, 200) }; } };
const result = {
  words: WORDS,
  boards: seeds.map(s => attempt(() => createBoard(seeded(s)))),
  repeat: attempt(() => createBoard(seeded(seeds[0]))),
  unseeded: [attempt(() => createBoard()), attempt(() => createBoard())],
  lines: patterns.map(p => attempt(() => completedLines([...p].map(c => c === '1')))),
};
process.stdout.write('\n' + JSON.stringify(result) + '\n');
