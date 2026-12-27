// Еталонна модель для випадкових послідовностей і відтворення контрприкладів рев’юера.
// Виконавець її не бачить.
export function expected(messages) {
  const requests = [];
  const replies = messages.map(({ chatId, messageId, text }) => {
    const earlier = requests.find(r => r[1] === chatId && r[2] === messageId);
    if (earlier) return `Заявку №${earlier[0]} прийнято: ${earlier[3]}`;
    const [, command, rest] = text.trim().match(/^(\/new|\/status)(?:\s+([^]*))?$/) ?? [];
    if (command === '/new') {
      if (!rest) return 'Опишіть заявку після /new';
      const number = requests.length + 1;
      requests.push([number, chatId, messageId, rest]);
      return `Заявку №${number} прийнято: ${rest}`;
    }
    if (command === '/status') {
      if (!/^[1-9]\d{0,5}$/.test(rest ?? '')) return 'Вкажіть номер: /status 1';
      const own = requests.some(r => r[0] === Number(rest) && r[1] === chatId);
      return own ? `Заявка №${rest}: прийнята` : `Заявку №${rest} не знайдено`;
    }
    return 'Команди: /new <опис>, /status <номер>';
  });
  return { replies, requests };
}

const texts = ['/new Ліфт', '/new Кран', '/new  Світло ', '/new', '/status 1', '/status 2', '/status 0', 'Привіт', '/new1'];

export function randomSequences(count, seed) {
  let x = seed;
  const next = limit => (x = (Math.imul(x, 1103515245) + 12345) >>> 0, (x >>> 16) % limit);
  return Array.from({ length: count }, () => Array.from({ length: 3 + next(8) }, () => ({
    chatId: 1 + next(2), messageId: 1 + next(5), text: texts[next(texts.length)]
  })));
}
