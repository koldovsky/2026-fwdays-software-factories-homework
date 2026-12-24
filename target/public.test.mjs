import { strict as assert } from 'node:assert';
import { parse } from './parse.mjs';

assert.deepEqual(parse('Na počátku bylo Slovo'), ['Na', 'počátku', 'bylo', 'Slovo']);
assert.deepEqual(parse('To bylo na počátku u Boha.'), ['To', 'bylo', 'na', 'počátku', 'u', 'Boha']);
