import { isDeepStrictEqual as equal } from 'node:util';
import { ensure } from '../../verification/gates.mjs';

export const component = 'packages/web/src/components/FilesTab.tsx';
export const newTest = 'packages/web/src/components/FilesTab.sort.test.tsx';
const labels = ['Спочатку нові', 'Спочатку менші', 'Спочатку більші'];
const example = [90, 1000, 90];
const cycle = ['click', 'click', 'click'];

// Вхід у порядку від найновішого до найстарішого. Для стрічки потрібний зворотний порядок.
function scenario(criterion, id, sizes, actions) {
  const files = sizes.map((size, i) => ({
    name: String.fromCharCode(97 + i) + (i === 3 ? '.md' : '.txt'),
    author: i >= 1 && i <= 3 ? 'p1' : 'moderator', size,
  }));
  return { id, criterion, input: { files, actions } };
}

// Ранги обчислюємо за кількістю попередників, без компаратора продукту.
export function frames({ files, actions }) {
  let mode = 0, query = '', author = '';
  return ['open', ...actions].map(action => {
    if (action === 'open' || action === 'reopen') {
      mode = 0;
      query = author = '';
    } else if (['click', 'Enter', 'Space'].includes(action)) mode = (mode + 1) % 3;
    else if (action.startsWith('query=')) query = action.slice(6);
    else if (action.startsWith('author=')) author = action.slice(7);
    else throw new Error('Невідома дія перевірки.');
    const visible = files.filter(f => (!author || f.author === author) && f.name.includes(query));
    const names = [];
    visible.forEach((f, i) => {
      const rank = mode === 0 ? i : visible.filter((g, j) => g.size === f.size ? j < i
        : mode === 1 ? g.size < f.size : g.size > f.size).length;
      names[rank] = f.name;
    });
    return { names, query, author, label: files.length ? labels[mode] : null,
      message: !files.length ? 'У чаті поки немає файлів' : !names.length ? 'Нічого не знайдено.' : null };
  });
}

export function suites(){ throw new Error("Закриті перевірки відсутні у відкритому пакеті."); }
