import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

try {
    const candidate = path.resolve(process.env.FACTORY_CANDIDATE_DIR);
    const { mergeIntervals } = await import(
        pathToFileURL(path.join(candidate, 'merge-intervals.js')).href
    );
    assert.equal(typeof mergeIntervals, 'function');

    const checks = [
        ['overlap', () => assert.deepEqual(mergeIntervals([[1,3],[2,6],[8,10],[9,12]]), [[1,6],[8,12]])],
        ['touching', () => assert.deepEqual(mergeIntervals([[1,3],[3,5]]), [[1,5]])],
        ['disjoint', () => assert.deepEqual(mergeIntervals([[1,2],[3,4]]), [[1,2],[3,4]])],
        ['nested-duplicates', () => assert.deepEqual(mergeIntervals([[1,8],[2,3],[1,8],[4,6]]), [[1,8]])],
        ['unsorted', () => assert.deepEqual(mergeIntervals([[8,10],[-2,2],[1,4]]), [[-2,4],[8,10]])],
        ['empty', () => assert.deepEqual(mergeIntervals([]), [])],
        ['invalid-input', () => {
            for (const input of [null, undefined, 'text', [null], [[1]], [[1,2,3]], [[3,1]], [['1',2]], [[NaN,2]], [[1,Infinity]], [[1.5,3]], [[1,Number.MAX_SAFE_INTEGER+1]]])
                assert.throws(() => mergeIntervals(input), TypeError);
        }],
        ['no-mutation', () => {
            const input = [[8,10],[1,3],[2,6]];
            const original = structuredClone(input);
            mergeIntervals(input);
            assert.deepEqual(input, original);
        }],
        ['no-alias', () => {
            const input = [[1,3],[8,10]];
            const original = structuredClone(input);
            mergeIntervals(input)[0][0] = 99;
            assert.deepEqual(input, original);
        }]
    ];

    const cases = checks.map(([id, check]) => {
        try { check(); return { id, status: 'passed' }; }
        catch (error) { return { id, status: 'failed', details: error.message }; }
    });

    const status = cases.every(c => c.status === 'passed') ? 'passed' : 'failed';
    console.log(JSON.stringify({ status, cases }));
    process.exitCode = status === 'passed' ? 0 : 1;
} catch (error) {
    console.error(`Evaluator error: ${error.message}`);
    process.exitCode = 1;
}