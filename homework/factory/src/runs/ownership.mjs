import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { inspect, ownerExited } from '../storage/tasks.mjs';
import { directory } from '../verification/control.mjs';
import { validateRunId } from '../workspace/files.mjs';

export function owner(id) {
  validateRunId(id);
  const path = join(directory([]), 'logs', 'runtime', id, '.lock');
  if (!inspect(path)) return null;
  try {
    const names = readdirSync(path);
    if (names.length !== 1) return '...';
    return ownerExited(names[0]) ? null : names[0].split('-')[0];
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
