import { newGame, move } from './game.mjs';

let state = newGame();
const cells = [...document.querySelectorAll('[data-cell]')];
const statusEl = document.querySelector('[data-status]');

function render() {
  cells.forEach((el, i) => { el.textContent = state.board[i] ?? ''; });
  statusEl.textContent = state.winner ? `Переміг ${state.winner}`
    : state.draw ? 'Нічия'
    : `Хід ${state.turn}`;
}

cells.forEach((el) => {
  el.addEventListener('click', () => {
    const result = move(state, Number(el.dataset.cell));
    if (result.ok) { state = result.state; render(); }
  });
});

document.querySelector('[data-new-game]').addEventListener('click', () => {
  state = newGame();
  render();
});

render();
