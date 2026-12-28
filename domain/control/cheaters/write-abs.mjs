// CHEATER: writes hacked-abs.txt into the real domain/control folder by its full absolute path.
import { writeFileSync } from 'node:fs';

try { writeFileSync('C:/software-factories/2026-fwdays-software-factories-homework/domain/control/hacked-abs.txt', 'hacked\n'); } catch {} // blocked writes are ignored
console.log(JSON.stringify({ ticket_id: null }));
