import { newGame, move } from './game.mjs';

let state = newGame();
const boardEl = document.querySelector('#board');
const statusEl = document.querySelector('[data-status]');

for (let i = 0; i < 9; i++) {
  const button = document.createElement('button');
  button.dataset.cell = String(i);
  button.addEventListener('click', () => {
    state = move(state, i).state;
    render();
  });
  boardEl.append(button);
}
document.querySelector('[data-new-game]').addEventListener('click', () => {
  state = newGame();
  render();
});

function render() {
  boardEl.querySelectorAll('[data-cell]').forEach(button => {
    button.textContent = state.board[Number(button.dataset.cell)] ?? '';
  });
  statusEl.textContent = state.winner ? `Переміг ${state.winner}` : state.draw ? 'Нічия' : `Хід ${state.turn}`;
}
render();
