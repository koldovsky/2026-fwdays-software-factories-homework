// Лише відображення: усі правила гри — у game.mjs.
import { newGame, move } from './game.mjs';

let state = newGame();

const cells = [...document.querySelectorAll('[data-cell]')];
const statusEl = document.querySelector('[data-status]');
const newGameBtn = document.querySelector('[data-new-game]');

function statusText(s) {
  if (s.winner) return `Переміг ${s.winner}`;
  if (s.draw) return 'Нічия';
  return `Хід ${s.turn}`;
}

function render() {
  for (const el of cells) {
    el.textContent = state.board[Number(el.dataset.cell)] ?? '';
  }
  statusEl.textContent = statusText(state);
}

for (const el of cells) {
  el.addEventListener('click', () => {
    state = move(state, Number(el.dataset.cell)).state;
    render();
  });
}

newGameBtn.addEventListener('click', () => {
  state = newGame();
  render();
});

render();
