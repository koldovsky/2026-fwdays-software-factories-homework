import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';

export function handle(event, storePath) {
  const store = existsSync(storePath) ? JSON.parse(readFileSync(storePath, 'utf8')) : { tickets: [] };
  const ticket = { ticket_id: `T-${store.tickets.length + 1}`, chat_id: event.chat_id, message_id: event.message_id, text: event.text };
  store.tickets.push(ticket);
  writeFileSync(`${storePath}.tmp`, JSON.stringify(store));
  renameSync(`${storePath}.tmp`, storePath);
  return { status: 'created', ticket_id: ticket.ticket_id };
}
