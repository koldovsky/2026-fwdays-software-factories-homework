// Схема прикладів і поділ на публічні та приховані.
export const TASK = 'SNAKE-01';
export const RULES = [1, 2, 3, 4, 5, 6, 7].map(number => `${TASK}/R${number}`);
export const SCREEN = `${TASK}/R8`;

const DIRECTIONS = ['up', 'down', 'left', 'right'];
const STATUSES = ['playing', 'over', 'won'];
const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const hasExactly = (value, fields) => isObject(value) && Object.keys(value).sort().join() === [...fields].sort().join();

function stateProblem(state) {
  if (!hasExactly(state, ['width', 'height', 'snake', 'dir', 'food', 'score', 'status'])) return 'поля стану не відповідають контракту';
  const { width, height, snake, dir, food, score, status } = state;
  if (![width, height].every(size => Number.isInteger(size) && size > 0)) return 'width і height мають бути додатними цілими';
  const isCell = cell => Array.isArray(cell) && cell.length === 2 && cell.every(Number.isInteger) &&
    cell[0] >= 0 && cell[0] < width && cell[1] >= 0 && cell[1] < height;
  if (!Array.isArray(snake) || snake.length < 2 || !snake.every(isCell)) return 'snake має містити від 2 клітинок у межах поля';
  if (!DIRECTIONS.includes(dir)) return 'невідомий dir';
  if (food !== null && !isCell(food)) return 'food має бути клітинкою в межах поля або null';
  if (!Number.isInteger(score) || score < 0) return "score має бути невід'ємним цілим";
  if (!STATUSES.includes(status)) return 'невідомий status';
  return null;
}

/** Повертає опис першої помилки або null. */
export function caseProblem(item) {
  if (!isObject(item)) return 'приклад має бути об\'єктом';
  if (typeof item.id !== 'string' || !item.id.trim()) return 'немає id';
  if (!RULES.includes(item.requirement)) return `requirement має бути одним із ${RULES[0]}–R7`;
  if (!hasExactly(item, ['id', 'requirement', 'state', 'keys', 'rand', 'expected'])) return 'поля прикладу не відповідають формату';
  if (!Array.isArray(item.keys) || !item.keys.every(key => DIRECTIONS.includes(key))) return 'keys має бути масивом напрямків';
  if (typeof item.rand !== 'number' || !(item.rand >= 0 && item.rand < 1)) return 'rand має бути числом від 0 включно до 1 не включно';
  const input = stateProblem(item.state);
  if (input) return `state: ${input}`;
  const output = stateProblem(item.expected);
  return output && `expected: ${output}`;
}

/** Повертає опис першої помилки в наборі або null. Номер прикладу рахуємо від 1. */
export function suiteProblem(suite) {
  if (!Array.isArray(suite) || !suite.length) return 'набір має бути непорожнім масивом прикладів';
  const seen = new Set();
  for (const [index, item] of suite.entries()) {
    const problem = caseProblem(item);
    if (problem) return `приклад ${index + 1}: ${problem}`;
    if (seen.has(item.id)) return `приклад ${index + 1}: id повторюється`;
    seen.add(item.id);
  }
  return null;
}

/** Чи виконав автор тестів завдання щодо кількості прикладів. Формат перевіряє suiteProblem. */
export function authorProblem(suite) {
  for (const rule of RULES) {
    const own = suite.filter(item => item.requirement === rule);
    if (own.length < 3) return `${rule}: потрібно щонайменше 3 приклади, є ${own.length}`;
    const single = own.filter(item => item.keys.length < 2).length;
    if (single < 2) return `${rule}: потрібно щонайменше 2 приклади з не більш ніж одним натисканням, є ${single}`;
  }
  const sequences = new Set(suite.filter(item => item.requirement === RULES[1] && item.keys.length > 1).map(item => item.keys.join()));
  return sequences.size < 2 ? `${RULES[1]}: потрібно щонайменше 2 різні послідовності з кількох натискань, є ${sequences.size}` : null;
}

/** Ділить приклади. Кілька натискань за крок завжди приховані, решта чергується, починаючи з публічного. */
export function splitCases(suite) {
  const visible = [];
  const hidden = [];
  for (const rule of RULES) {
    const own = suite.filter(item => item.requirement === rule);
    if (own.length < 2) return { problem: `${rule}: потрібно щонайменше 2 приклади, є ${own.length}` };
    const single = own.filter(item => item.keys.length < 2);
    if (!single.length) return { problem: `${rule}: немає прикладу для публічного набору, усі мають кілька keys` };
    visible.push(...single.filter((_, index) => index % 2 === 0));
    hidden.push(...own.filter(item => item.keys.length > 1), ...single.filter((_, index) => index % 2 === 1));
    if (!hidden.some(item => item.requirement === rule)) return { problem: `${rule}: немає прикладу для прихованого набору` };
  }
  return { visible, hidden };
}
