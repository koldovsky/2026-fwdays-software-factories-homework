// Identity of files and folders: SHA-256 of a sorted list of path, size and SHA-256 of each file.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const fileEntry = (path, bytes) => ({ path, size: bytes.length, sha256: sha256(bytes) });
export const digestOf = entries => sha256(JSON.stringify([...entries].sort((left, right) => left.path < right.path ? -1 : 1)));

const walk = dir => readdirSync(dir, { recursive: true, withFileTypes: true }).map(item => ({
  path: relative(dir, join(item.parentPath, item.name)).split(sep).join('/'), item }));

export const manifest = dir => walk(dir).filter(({ item }) => item.isFile())
  .map(({ path }) => fileEntry(path, readFileSync(join(dir, path)))).sort((left, right) => left.path < right.path ? -1 : 1);
export const manifestDigest = dir => digestOf(manifest(dir));

// Links, sockets and devices: never followed, so they have to be named.
export const irregularFiles = dir => walk(dir).filter(({ item }) => !item.isFile() && !item.isDirectory()).map(({ path }) => path).sort();
