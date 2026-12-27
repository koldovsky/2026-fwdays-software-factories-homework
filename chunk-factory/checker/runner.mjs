// Працює всередині контейнера. Отримує лише входи, еталонів тут немає.
import { readFileSync } from 'node:fs';
const { chunk } = await import('/candidate.mjs');
const inputs = JSON.parse(readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(inputs.map(args => {
  try { return { value: chunk(...args) }; } catch (error) { return { throws: String(error?.name) }; }
})));
