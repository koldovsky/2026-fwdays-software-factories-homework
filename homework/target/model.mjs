// Синтетична вкладка. Файли на вході вже впорядковані від найновіших.
export function filesTab(files, order) {
  const labels = ['Спочатку нові', 'Спочатку менші', 'Спочатку більші'];
  const entries = files.map(({name, size, author}) => ({attachment:{name, size}, author}));
  let sortMode = 0, query = '', author = '';

  function view() {
    const shown = entries.filter(row => (!author || row.author === author)
      && row.attachment.name.toLowerCase().includes(query.trim().toLowerCase()));
    const ordered = order(shown, sortMode);
    return {
      names: ordered.map(row => row.attachment.name), query, author,
      label: files.length ? labels[sortMode] : null,
      message: !files.length ? 'У чаті поки немає файлів' : !shown.length ? 'Нічого не знайдено.' : null,
    };
  }

  function dispatch(action) {
    if (action === 'reopen') {
      sortMode = 0;
      query = author = '';
    } else if (['click', 'Enter', 'Space'].includes(action)) {
      sortMode = (sortMode + 1) % labels.length;
    } else if (action.startsWith('query=')) query = action.slice(6);
    else if (action.startsWith('author=')) author = action.slice(7);
    else throw new Error('Невідома дія');
    return view();
  }
  return {view, dispatch};
}
