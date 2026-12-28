// Контрольний дефект 4.5: chunk() правильний, але індексатор «прибирає зайві пробіли» перед записом.
// Модульні тести chunk() цього не бачать.
import { readFileSync, writeFileSync } from 'node:fs';
import { chunk } from '../release/chunk.mjs';

const [input, output, size = 200, overlap = 40] = process.argv.slice(2);
const chunks = chunk(readFileSync(input, 'utf8'), Number(size), Number(overlap));
writeFileSync(output, chunks.map((text, id) => JSON.stringify({ id, text: text.trim() }) + '\n').join(''));
