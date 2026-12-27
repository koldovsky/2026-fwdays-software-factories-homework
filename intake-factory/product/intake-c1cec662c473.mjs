const HELP = 'Команди: /new <опис>, /status <номер>';

export function initialState() {
  return { requests: [] };
}

function acceptedReply(req) {
  return `Заявку №${req.number} прийнято: ${req.text}`;
}

export function handleMessage(state, message) {
  const { chatId, messageId } = message;
  const text = message.text.trim();

  // Повтор того самого повідомлення в тому самому чаті: та сама відповідь, без змін.
  const dup = state.requests.find((r) => r.chatId === chatId && r.messageId === messageId);
  if (dup) return { state, reply: acceptedReply(dup) };

  if (/^\/new(\s|$)/.test(text)) {
    const desc = text.slice(4).trim();
    if (desc === '') return { state, reply: 'Опишіть заявку після /new' };
    const req = { number: state.requests.length + 1, chatId, messageId, text: desc };
    return {
      state: { ...state, requests: [...state.requests, req] },
      reply: acceptedReply(req),
    };
  }

  if (/^\/status(\s|$)/.test(text)) {
    const m = /^\/status\s+([1-9]\d{0,5})$/.exec(text);
    if (!m) return { state, reply: 'Вкажіть номер: /status 1' };
    const n = Number(m[1]);
    const found = state.requests.some((r) => r.number === n && r.chatId === chatId);
    return {
      state,
      reply: found ? `Заявка №${n}: прийнята` : `Заявку №${n} не знайдено`,
    };
  }

  return { state, reply: HELP };
}
