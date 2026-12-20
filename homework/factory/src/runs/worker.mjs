import { execute } from './runtime.mjs';
import '../export/events.mjs';

function reply(message) {
  if (!process.connected) return;
  // Поки контролер готував клон, батьківський CLI міг уже закрити IPC.
  process.send(message, () => { if (process.connected) process.disconnect(); });
}

if (process.send) {
  process.once('message', async options => {
    try { await execute(options, id => reply({ id })); }
    catch (error) {
      reply({ error: error.message });
      process.exitCode = 1;
    }
  });
}
