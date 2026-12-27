// Працює всередині контейнера. Отримує лише входи, без очікуваних відповідей.
import { isDeepStrictEqual } from 'node:util';

let text = '';
for await (const chunk of process.stdin) text += chunk;
let check, fatal;
try { ({ check } = await import('/work/policy.mjs')); } catch (error) { fatal = String(error); }
console.log(JSON.stringify(JSON.parse(text).map(input => {
  if (fatal) return { error: fatal };
  const before = structuredClone(input);
  try {
    const out = check(input);
    return isDeepStrictEqual(before, input) ? { out } : { error: 'вхід змінено' };
  } catch (error) { return { error: String(error) }; }
})));
