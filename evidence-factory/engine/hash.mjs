import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const digest = data => createHash('sha256').update(data).digest('hex');

export function readTree(dir, prefix = '') {
  const files = new Map();
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) for (const [key, value] of readTree(dir, path)) files.set(key, value);
    else if (entry.isFile()) files.set(path, readFileSync(join(dir, path)));
    else throw new Error(`Символьне посилання або спеціальний файл заборонено: ${path}`);
  }
  return files;
}
export const hashTree = files => digest(JSON.stringify([...files].map(([path, bytes]) => [path, digest(bytes)]).sort((a, b) => a[0] < b[0] ? -1 : 1)));
export const hashDir = dir => hashTree(readTree(dir));
