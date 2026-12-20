import { newGame, move } from './game.mjs';

let state = newGame();
const cells = [...document.querySelectorAll('[data-cell]')];
const status = document.querySelector('[data-status]');

function render() {
  cells.forEach(el => { el.textContent = state.board[Number(el.dataset.cell)] ?? ''; });
  status.textContent = state.winner ? `Переміг ${state.winner}` : state.draw ? 'Нічия' : `Хід ${state.turn}`;
}

cells.forEach(el => el.addEventListener('click', () => {
  state = move(state, Number(el.dataset.cell)).state;
  render();
}));

document.querySelector('[data-new-game]').addEventListener('click', () => {
  state = newGame();
  render();
});

render();
