import { WORDS, createBoard, completedLines } from './bingo.mjs';

const STORAGE_KEY = 'ai-bingo-v1';
const QUIPS = [
  'Your synergy has been successfully leveraged.',
  'Series A funding is on its way.',
  'You are now legally a thought leader.',
  'The speaker has been replaced by an agent.',
  'Please update your profile to "AI Visionary".',
  'This win was 100% not hallucinated.',
];

const grid = document.querySelector('[data-board]');
const splash = document.querySelector('[data-bingo]');
const quip = document.querySelector('[data-quip]');

function freshState() {
  return { board: createBoard(), marked: Array.from({ length: 25 }, (_, i) => i === 12) };
}

function isValid(state) {
  const { board, marked } = state ?? {};
  return Array.isArray(board) && board.length === 25 && board[12] === 'FREE'
    && WORDS.every((word) => board.includes(word))
    && Array.isArray(marked) && marked.length === 25
    && marked.every((m) => typeof m === 'boolean') && marked[12];
}

// Storage can be blocked or full: the game then works without persistence.
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (isValid(saved)) return saved;
  } catch {}
  return null;
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

const cells = Array.from({ length: 25 }, (_, i) => {
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.dataset.cell = i;
  cell.addEventListener('click', () => toggle(i));
  grid.append(cell);
  return cell;
});

function render() {
  const winning = completedLines(state.marked).map((id) => id.split('-'));
  cells.forEach((cell, i) => {
    cell.textContent = state.board[i];
    cell.setAttribute('aria-pressed', String(state.marked[i]));
    cell.classList.toggle('win', winning.some(([type, n]) =>
      Number(n) === (type === 'row' ? Math.floor(i / 5) : i % 5)));
  });
}

function toggle(i) {
  if (i === 12) return;
  const before = completedLines(state.marked);
  state.marked[i] = !state.marked[i];
  const isNewLine = completedLines(state.marked).some((id) => !before.includes(id));
  save();
  render();
  if (isNewLine) {
    quip.textContent = QUIPS[Math.floor(Math.random() * QUIPS.length)];
    splash.showModal();
  }
}

splash.querySelector('[data-close]').addEventListener('click', () => splash.close());

document.querySelector('[data-new-board]').addEventListener('click', () => {
  state = freshState();
  save();
  render();
});

let state = load() ?? freshState();
save();
render();
