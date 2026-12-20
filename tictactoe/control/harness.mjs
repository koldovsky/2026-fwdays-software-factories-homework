// Довірений харнес. Запускається ЛИШЕ під `node --permission --allow-fs-read=<кандидат>` (див. sandbox.mjs).
// Читає сценарії зі stdin, виконує кандидата, друкує результат з одноразовим nonce. Порівняння з еталонами робить батько.
// Усе потрібне беремо ДО імпорту кандидата, щоб його код не підмінив посилання на вбудовані функції.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const parse = JSON.parse;
const stringify = JSON.stringify;
const write = process.stdout.write.bind(process.stdout);
const input = parse(readFileSync(0, 'utf8'));
const dir = resolve(process.argv[2]);
const SPECIAL = { NaN: NaN, undefined: undefined, Infinity: Infinity, '-Infinity': -Infinity };
const decode = value => (value !== null && typeof value === 'object' && '$' in value ? SPECIAL[value.$] : value);
const clone = value => (value === undefined ? null : parse(stringify(value)));

const { newGame, move } = await import(pathToFileURL(resolve(dir, 'game.mjs')).href);

const results = {};
for (const scenario of input.scenarios) {
  try {
    let state = newGame();
    const steps = [];
    const start = clone(state);
    for (const raw of scenario.cells) {
      const before = clone(state);
      const result = move(state, decode(raw));
      const after = clone(state);
      steps.push({ before, after, ok: result.ok, state: clone(result.state) });
      state = result.state;
    }
    results[scenario.id] = { start, steps };
  } catch (error) {
    results[scenario.id] = { error: String(error?.message ?? error) };
  }
}
write(`\n${input.nonce}${stringify(results)}\n`);
