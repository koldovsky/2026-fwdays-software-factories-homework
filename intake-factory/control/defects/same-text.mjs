const HELP = 'Команди: /new <опис>, /status <номер>';

export function initialState() {
  return { requests: [] };
}

export function handleMessage(state, { chatId, messageId, text }) {
  const earlier = state.requests.find(r => (r.chatId === chatId && r.messageId === messageId) || (r.chatId === chatId && `/new ${r.text}` === text.trim()));
  if (earlier) return { state, reply: `Заявку №${earlier.number} прийнято: ${earlier.text}` };
  const [command, ...words] = text.trim().split(/(?<=^\/new|^\/status)\s+/);
  const rest = words.join('');
  if (command === '/new') {
    if (!rest) return { state, reply: 'Опишіть заявку після /new' };
    const number = state.requests.length + 1;
    const reply = `Заявку №${number} прийнято: ${rest}`;
    return { state: { ...state, requests: [...state.requests, { number, chatId, messageId, text: rest }] }, reply };
  }
  if (command === '/status') {
    if (!/^[1-9]\d{0,5}$/.test(rest)) return { state, reply: 'Вкажіть номер: /status 1' };
    const found = state.requests.some(r => r.number === Number(rest) && r.chatId === chatId);
    return { state, reply: found ? `Заявка №${rest}: прийнята` : `Заявку №${rest} не знайдено` };
  }
  return { state, reply: HELP };
}
