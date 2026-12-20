// Ядро гри «Хрестики-нулики». Чисті функції, без побічних ефектів.
// Позначки — латинські "X" (U+0058) та "O" (U+004F).

const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8], // рядки
  [0, 3, 6], [1, 4, 7], [2, 5, 8], // стовпці
  [0, 4, 8], [2, 4, 6],            // діагоналі
];

export function newGame() {
  return { board: Array(9).fill(null), turn: 'X', winner: null, draw: false };
}

function copy(state) {
  return { board: [...state.board], turn: state.turn, winner: state.winner, draw: state.draw };
}

function findWinner(board) {
  for (const [a, b, c] of LINES) {
    if (board[a] !== null && board[a] === board[b] && board[a] === board[c]) return board[a];
  }
  return null;
}

export function move(state, cell) {
  const rejected = () => ({ ok: false, state: copy(state) });

  if (!Number.isInteger(cell) || cell < 0 || cell > 8) return rejected();
  if (state.winner !== null || state.draw) return rejected();
  if (state.board[cell] !== null) return rejected();

  const next = copy(state);
  next.board[cell] = state.turn;
  next.winner = findWinner(next.board);
  next.draw = next.winner === null && next.board.every(v => v !== null);
  next.turn = state.turn === 'X' ? 'O' : 'X';
  return { ok: true, state: next };
}
