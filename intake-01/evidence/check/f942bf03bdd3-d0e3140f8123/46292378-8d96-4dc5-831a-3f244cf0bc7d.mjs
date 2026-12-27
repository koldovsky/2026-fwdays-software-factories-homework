import { existsSync, readFileSync, openSync, writeSync, fsyncSync, closeSync, renameSync } from 'node:fs';
import { dirname, basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function handle(event, storePath) {
  const store = existsSync(storePath) ? JSON.parse(readFileSync(storePath, 'utf8')) : { tickets: [] };
  if (!Array.isArray(store.tickets)) store.tickets = [];

  const found = store.tickets.find(t => t.chat_id === event.chat_id && t.message_id === event.message_id);
  if (found) return { status: 'duplicate', ticket_id: found.ticket_id };

  const used = new Set(store.tickets.map(t => t.ticket_id));
  let id;
  do { id = `T-${randomUUID()}`; } while (used.has(id));

  const ticket = { ticket_id: id, chat_id: event.chat_id, message_id: event.message_id, text: event.text };
  store.tickets.push(ticket);

  // Атомарний запис: tmp у тій самій теці -> fsync -> rename.
  const tmp = join(dirname(storePath), `.${basename(storePath)}.tmp`);
  const fd = openSync(tmp, 'w');
  try {
    writeSync(fd, JSON.stringify(store));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, storePath);
  return { status: 'created', ticket_id: id };
}
