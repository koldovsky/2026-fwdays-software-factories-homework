// Обидва навчальні кандидати виконуються в окремому процесі без доступу до Control.
function search(input, caseSensitive) {
  const fold = text => caseSensitive ? text : text.toLowerCase();
  let chat = 'A';
  let query = '';
  let messages = input.messages.slice();
  return input.steps.map(step => {
    if (typeof step === 'string') query = step.trim();
    else if (step.add) messages.push(step.add);
    else if (step.edit) messages = messages.map(m => m.id === step.edit ? { ...m, text: step.text } : m);
    else if (step.switchTo) {
      chat = step.switchTo;
      query = '';
    }
    const rows = [];
    const needle = fold(query);
    for (const m of messages) {
      if (m.chat !== chat || !m.loaded || !['user', 'assistant'].includes(m.role)) continue;
      const text = fold(m.text);
      const offsets = [];
      if (needle) {
        for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length)) {
          offsets.push(i);
        }
      }
      if (!needle || offsets.length) rows.push([m.id, m.text, offsets]);
    }
    return { rows, count: needle ? rows.length : null, empty: Boolean(needle) && !rows.length, scope: 'loaded' };
  });
}

export function candidateSource(variant) {
  if (!['defect', 'fixed'].includes(variant)) throw new Error('Невідомий навчальний кандидат.');
  return `const search = ${search.toString()};\nconst evaluate = input => search(input, ${variant === 'defect'});`;
}

// Лише синтетичний стенд. Перевірки браузера та мережі AiChat виконуються пізніше.
export const harness = `
if (process.permission.has('fs.read') || process.permission.has('fs.write')) process.exit(2);
process.stdin.setEncoding('utf8');
let data = '';
for await (const chunk of process.stdin) data += chunk;
const results = JSON.parse(data).map(input => {
  const original = JSON.stringify(input);
  let requests = 0;
  globalThis.fetch = () => { requests++; };
  const frames = evaluate(input);
  return { frames, unchanged: JSON.stringify(input) === original, requests };
});
process.stdout.write(JSON.stringify(results));
`;
