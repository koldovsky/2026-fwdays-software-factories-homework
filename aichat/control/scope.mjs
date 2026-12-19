import fs from 'node:fs';
const files = fs.readdirSync('.');
const ok = files.length === 1 && files[0] === 'sortFiles.ts'
  && fs.lstatSync(files[0]).isFile() && fs.statSync(files[0]).size <= 4096;
const status = ok ? 'passed' : 'failed';
console.log(JSON.stringify({status, cases: [{id: 'one-module', status}]}));
process.exitCode = ok ? 0 : 1;
