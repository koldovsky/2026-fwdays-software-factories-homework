export function initialState() {
  return { requests: [] };
}

export function handleMessage(state, message) {
  return { state, reply: '' };
}
