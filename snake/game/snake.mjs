const MOVES = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };

const sameCell = (a, b) => a[0] === b[0] && a[1] === b[1];

function freeCells(width, height, snake) {
  const taken = new Set(snake.map(([x, y]) => `${x},${y}`));
  const free = [];
  // SNAKE-01/R4: вільні клітинки перелічуємо рядками зверху вниз, у рядку зліва направо
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!taken.has(`${x},${y}`)) free.push([x, y]);
    }
  }
  return free;
}

export function step(state, keys, rand) {
  // SNAKE-01/R7: після завершення гри значення стану не змінюються
  if (state.status !== 'playing') return state;

  const { width, height, snake, food } = state;

  // SNAKE-01/R2: останнє натискання, не протилежне напрямку до початку кроку
  const dir = keys.findLast((key) => key !== OPPOSITE[state.dir]) ?? state.dir;

  // SNAKE-01/R1: голова переходить на одну клітинку в новому напрямку
  const head = [snake[0][0] + MOVES[dir][0], snake[0][1] + MOVES[dir][1]];
  const eats = food !== null && sameCell(head, food);

  // SNAKE-01/R6: хвіст, який звільняється на цьому кроці, не є перешкодою
  const obstacles = eats ? snake : snake.slice(0, -1);
  const outside = head[0] < 0 || head[0] >= width || head[1] < 0 || head[1] >= height;
  // SNAKE-01/R6: при зіткненні змінюються лише status і dir
  if (outside || obstacles.some((cell) => sameCell(cell, head))) {
    return { ...state, dir, status: 'over' };
  }

  // SNAKE-01/R1: тіло йде за головою; SNAKE-01/R3: з їжею хвіст лишається на місці
  const moved = [head, ...obstacles];
  if (!eats) return { ...state, snake: moved, dir };

  // SNAKE-01/R3: за з'їдену їжу рахунок зростає на 1
  const score = state.score + 1;
  const free = freeCells(width, height, moved);

  // SNAKE-01/R5: вільних клітинок немає — перемога
  if (free.length === 0) {
    return { ...state, snake: moved, dir, score, food: null, status: 'won' };
  }

  // SNAKE-01/R4: місце нової їжі визначає rand
  return { ...state, snake: moved, dir, score, food: free[Math.floor(rand * free.length)] };
}
