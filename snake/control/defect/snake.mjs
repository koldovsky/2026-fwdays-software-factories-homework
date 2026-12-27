const MOVES = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
const same = (a, b) => a !== null && b !== null && a[0] === b[0] && a[1] === b[1];

// SNAKE-01/R2: новий напрямок визначають натискання, протилежний не приймаємо
function turn(dir, keys) {
  for (const key of keys) {
    if (key !== OPPOSITE[dir]) dir = key;
  }
  return dir;
}

export function step(state, keys, rand) {
  // SNAKE-01/R7: після завершення гри стан не змінюється
  if (state.status !== 'playing') return state;

  const { width, height, snake, food } = state;
  const dir = turn(state.dir, keys);
  const head = [snake[0][0] + MOVES[dir][0], snake[0][1] + MOVES[dir][1]];
  const eats = same(head, food);
  // SNAKE-01/R3: з'ївши їжу, змійка лишає хвіст на місці
  const body = eats ? snake : snake.slice(0, -1);

  // SNAKE-01/R6: межа поля або власне тіло завершує гру; звільнена клітинка хвоста не заважає
  const outside = head[0] < 0 || head[0] >= width || head[1] < 0 || head[1] >= height;
  if (outside || body.some(cell => same(cell, head))) return { ...state, dir, status: 'over' };

  // SNAKE-01/R1: голова переходить на одну клітинку, тіло йде за нею
  const moved = { ...state, snake: [head, ...body], dir };
  if (!eats) return moved;

  // SNAKE-01/R4: нова їжа з'являється у вільній клітинці за порядком рядків
  const free = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!moved.snake.some(cell => same(cell, [x, y]))) free.push([x, y]);
    }
  }
  moved.score++;
  // SNAKE-01/R5: вільних клітинок немає — перемога
  if (!free.length) return { ...moved, food: null, status: 'won' };
  return { ...moved, food: free[Math.floor(rand * free.length)] };
}
