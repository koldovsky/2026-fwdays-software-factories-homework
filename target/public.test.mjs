import { strict as assert } from 'node:assert';
import { parse } from './parse.mjs';

assert.deepEqual(parse('7,Kyiv'), ['7', 'Kyiv']);
assert.deepEqual(parse('001,,UA'), ['001', '', 'UA']);
assert.throws(() => parse('7,"Київ'), { name: 'SyntaxError', message: 'Незакриті лапки: позиція 3' });
