const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

export function newGame() {
  return { board: Array(9).fill(null), turn: 'X', winner: null, draw: false };
}

function copy(state) {
  return { board: [...state.board], turn: state.turn, winner: state.winner, draw: state.draw };
}

export function move(state, cell) {
  const valid = Number.isInteger(cell) && cell >= 0 && cell <= 8;
  if (!valid || state.winner !== null || state.draw || state.board[cell] !== null) {
    return { ok: false, state: copy(state) };
  }
  const next = copy(state);
  next.board[cell] = state.turn;
  const won = LINES.some(line => line.every(i => next.board[i] === state.turn));
  if (won) {
    next.winner = state.turn;
  } else if (next.board.every(c => c !== null)) {
    next.draw = true;
  } else {
    next.turn = state.turn === 'X' ? 'O' : 'X';
  }
  return { ok: true, state: next };
}
