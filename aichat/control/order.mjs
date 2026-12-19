import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { isolated } from './sandbox.mjs';

// Public regression set. Only inputs go to the container.
const cases = [
  ['newest', 'newest', [90, 1000, 200], [0, 1, 2]],
  ['largest', 'largest', [90, 1000, 200], [1, 2, 0]],
  ['smallest', 'smallest', [90, 1000, 200], [0, 2, 1]],
  ['stable', 'largest', [0, 7, 0, 7, 0], [1, 3, 0, 2, 4]],
  ['empty', 'smallest', [], []],
  ['filtered', 'smallest', [4294967296, 0, 0], [1, 2, 0]],
];
const inputs = cases.map(([, mode, sizes]) => ({
  mode, files: sizes.map((size, id) => ({attachment: {id, size}, name: 'file-' + id})),
}));
const source = readFileSync('sortFiles.ts', 'utf8');
const outputs = isolated(source + `
  const inputs = ${JSON.stringify(inputs)};
  console.log(JSON.stringify(inputs.map(({mode, files}) => {
    const result = sortFiles(files, mode);
    return {result, files};
  })));
`);
if (!Array.isArray(outputs) || outputs.length !== inputs.length) throw Error('Incomplete reply');
const results = cases.map(([id, , , indices], i) => {
  const expected = indices.map(j => inputs[i].files[j]);
  const actual = outputs[i].result;
  if (isDeepStrictEqual(actual, expected)) return {id, status: 'passed'};
  const sizes = rows => rows.map(row => row.attachment.size).join(', ');
  return {id, status: 'failed', details: 'bytes expected [' + sizes(expected) + '] got [' + sizes(actual) + ']'};
});
const unchanged = inputs.every(({files}, i) => isDeepStrictEqual(outputs[i].files, files));
results.push({id: 'unchanged', status: unchanged ? 'passed' : 'failed'});
const ok = results.every(c => c.status === 'passed');
console.log(JSON.stringify({status: ok ? 'passed' : 'failed', cases: results}));
process.exitCode = ok ? 0 : 1;
