import { readFileSync } from 'node:fs';
import { order } from './order.mjs';
import { filesTab } from './model.mjs';

// Вхід містить лише синтетичні файли та послідовності дій.
const inputs = JSON.parse(readFileSync(0,'utf8'));
const frames = inputs.map(({files,actions}) => {
  const tab = filesTab(files,order);
  return [tab.view(), ...actions.map(tab.dispatch)];
});
process.stdout.write(JSON.stringify(frames));
