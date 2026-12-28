// Робочий результат: ділить будь-який текстовий файл випущеною версією.  node demo.mjs <файл> [size] [overlap]
import { readFileSync } from 'node:fs';
import { chunk } from './release/chunk.mjs';
const [file, size = 200, overlap = 40] = process.argv.slice(2);
if (!file) throw new Error('node demo.mjs <файл> [size] [overlap]');
const text = readFileSync(file, 'utf8');
const chunks = chunk(text, Number(size), Number(overlap));
const restored = chunks.map((part, index) => index ? Array.from(part).slice(Number(overlap)).join('') : part).join('');
console.log(`${file}: ${Array.from(text).length} символів → ${chunks.length} шматків`);
console.log(`останній шматок: ${JSON.stringify(chunks.at(-1)?.slice(-60))}`);
console.log(`текст відновлено без втрат: ${restored === text ? 'так' : 'НІ'}`);
