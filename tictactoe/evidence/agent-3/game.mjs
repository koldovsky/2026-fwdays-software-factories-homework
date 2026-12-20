const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

export function newGame() {
  return { board: Array(9).fill(null), turn: 'X', winner: null, draw: false };
}

function findWinner(board) {
  for (const [a, b, c] of LINES) {
    if (board[a] !== null && board[a] === board[b] && board[a] === board[c]) return board[a];
  }
  return null;
}

export function move(state, cell) {
  if (!Number.isInteger(cell) || cell < 0 || cell > 8) return { ok: false, state };
  if (state.winner !== null || state.draw) return { ok: false, state };
  if (state.board[cell] !== null) return { ok: false, state };

  const board = state.board.slice();
  board[cell] = state.turn;
  const winner = findWinner(board);
  const draw = winner === null && board.every(c => c !== null);
  return {
    ok: true,
    state: { board, turn: state.turn === 'X' ? 'O' : 'X', winner, draw },
  };
}
