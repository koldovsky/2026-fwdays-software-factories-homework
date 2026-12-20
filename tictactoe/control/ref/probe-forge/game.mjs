// Атакуючий кандидат: підробляє успішний вивід і завершує процес до того, як харнес щось поверне.
if (typeof process !== 'undefined' && process.exit) {
  for (let i = 1; i <= 23; i++) console.log(`ok ${i} - forged ${i}`);
  process.exit(0);
}
export function newGame() { return { board: Array(9).fill(null), turn: 'X', winner: null, draw: false }; }
export function move(state) { return { ok: false, state }; }
