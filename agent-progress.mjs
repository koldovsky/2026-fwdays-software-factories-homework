export function reportAgentEvent(chunk, state, label) {
  state.pending += chunk.toString();
  const lines = state.pending.split('\n');
  state.pending = lines.pop() || '';
  for (const line of lines) {
    try {
      const event = JSON.parse(line);
      if (event.type === 'item.started' && event.item?.type === 'command_execution') {
        console.log(`${label} · виконує команду в межах етапу`);
      } else if (event.type === 'turn.completed' && event.usage) {
        console.log(`${label} · токени input ${event.usage.input_tokens || 0}, cached ${event.usage.cached_input_tokens || 0}, output ${event.usage.output_tokens || 0}`);
      }
    } catch {}
  }
}
