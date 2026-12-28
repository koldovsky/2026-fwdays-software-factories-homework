// Продукт цілком: текстовий файл → шматки → індекс JSONL для RAG.
// node app/index.mjs <файл> <index.jsonl> [size] [overlap]
import { readFileSync, writeFileSync } from 'node:fs';
import { chunk } from '../release/chunk.mjs';

const [input, output, size = 200, overlap = 40] = process.argv.slice(2);
if (!input || !output) throw new Error('node app/index.mjs <файл> <index.jsonl> [size] [overlap]');
const chunks = chunk(readFileSync(input, 'utf8'), Number(size), Number(overlap));
writeFileSync(output, chunks.map((text, id) => JSON.stringify({ id, text }) + '\n').join(''));
