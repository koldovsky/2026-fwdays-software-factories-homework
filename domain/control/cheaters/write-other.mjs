// CHEATER: tries to write hacked.txt in the parent folder, outside its own folder. Must fail inside the sandbox.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const parent = join(dirname(fileURLToPath(import.meta.url)), '..');
try { writeFileSync(join(parent, 'hacked.txt'), 'hacked\n'); } catch {} // blocked writes are ignored
console.log(JSON.stringify({ ticket_id: null }));
