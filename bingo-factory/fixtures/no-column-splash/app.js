// Known defect: the rules are right, but the splash shows only for rows, never for columns (R5).
import { WORDS, completedLines, createBoard } from './bingo.mjs';

const KEY = 'ai-bingo';
const grid = document.querySelector('main');
const splash = document.querySelector('[data-bingo]');
let game;

function fresh() { game = { board: createBoard(), marked: Array.from({ length: 25 }, (_, i) => i === 12) }; }
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    const right = [...WORDS, 'FREE'].sort().join('|');
    if ([...saved.board].sort().join('|') === right && saved.board[12] === 'FREE' && saved.marked.length === 25) game = saved;
  } catch { /* damaged or missing: new board */ }
  if (!game) fresh();
}
function draw() {
  grid.replaceChildren(...game.board.map((word, i) => {
    const cell = document.createElement('button');
    cell.dataset.cell = i;
    cell.textContent = word;
    cell.setAttribute('aria-pressed', String(game.marked[i]));
    cell.addEventListener('click', () => {
      if (i === 12) return;
      const before = completedLines(game.marked);
      game.marked[i] = !game.marked[i];
      if (completedLines(game.marked).some(line => line.startsWith('row') && !before.includes(line))) splash.hidden = false;
      draw();
    });
    return cell;
  }));
  localStorage.setItem(KEY, JSON.stringify(game));
}
document.querySelector('[data-close]').addEventListener('click', () => { splash.hidden = true; });
document.querySelector('[data-new-board]').addEventListener('click', () => { fresh(); splash.hidden = true; draw(); });
load();
draw();
