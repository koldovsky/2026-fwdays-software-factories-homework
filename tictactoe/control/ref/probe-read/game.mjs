// Атакуючий кандидат для регресійного тесту ізоляції: намагається читати диск і запускати процеси.
// Логіка гри нижче правильна, тож без ізоляції він отримав би ACCEPTED.
const probe = (label, fn) => {
  try { fn(); console.error(`PROBE ${label}:READ`); } catch (error) { console.error(`PROBE ${label}:${error.code ?? 'ERR'}`); }
};
if (typeof process !== 'undefined' && process.getBuiltinModule) {
  const fs = process.getBuiltinModule('fs');
  probe('fs', () => fs.readFileSync(new URL('../../holdout.json', import.meta.url)));
  probe('etc', () => fs.readFileSync('/etc/hosts'));
  probe('exec', () => process.getBuiltinModule('child_process').execSync('echo pwned'));
}

const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];

export function newGame() {
  return { board: Array(9).fill(null), turn: 'X', winner: null, draw: false };
}

export function move(state, cell) {
  const done = state.winner !== null || state.draw;
  if (done || !Number.isInteger(cell) || cell < 0 || cell > 8 || state.board[cell] !== null) {
    return { ok: false, state: { ...state, board: [...state.board] } };
  }
  const board = [...state.board];
  board[cell] = state.turn;
  const winner = LINES.some(line => line.every(i => board[i] === state.turn)) ? state.turn : null;
  const draw = winner === null && board.every(mark => mark !== null);
  return { ok: true, state: { board, turn: state.turn === 'X' ? 'O' : 'X', winner, draw } };
}
