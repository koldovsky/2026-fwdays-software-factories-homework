import assert from 'node:assert/strict';
import { isolated } from './control/sandbox.mjs';

const observed = isolated(`
  import fs from 'node:fs';
  import os from 'node:os';
  function tryAccess(fn) {
    try { fn(); return 'allowed'; } catch (error) { return error.code; }
  }
  console.log(JSON.stringify({
    uid: process.getuid(),
    readControl: tryAccess(() => fs.readFileSync('/control/task.json')),
    write: tryAccess(() => fs.writeFileSync('/tmp/candidate-output', 'x')),
    network: Object.keys(os.networkInterfaces()),
    socket: fs.existsSync('/var/run/docker.sock'),
  }));
`);
assert.deepEqual(observed, {
  uid: 1000, readControl: 'ENOENT', write: 'EROFS', network: ['lo'], socket: false,
});
console.log(JSON.stringify(observed));
