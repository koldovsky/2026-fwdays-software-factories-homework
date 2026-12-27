import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = name => fileURLToPath(new URL(name, import.meta.url));
const { sha256 } = JSON.parse(readFileSync(path('current.json')));
const file = `intake-${sha256.slice(0, 12)}.mjs`;
if (createHash('sha256').update(readFileSync(path(file))).digest('hex') !== sha256) throw new Error('Файл не збігається з випущеним SHA');
const { initialState, handleMessage } = await import(`./${file}`);

mkdirSync(path('data'), { recursive: true });
const load = () => existsSync(path('data/state.json')) ? JSON.parse(readFileSync(path('data/state.json'))) : initialState();
const store = state => { writeFileSync(path('data/state.tmp'), JSON.stringify(state)); renameSync(path('data/state.tmp'), path('data/state.json')); };
const send = (response, status, type, body) => response.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff' }).end(body);
const port = Number(process.env.PORT ?? 4173);

createServer(async (request, response) => {
  const route = `${request.method} ${request.url}`;
  if (route === 'GET /') return send(response, 200, 'text/html; charset=utf-8', readFileSync(path('index.html')));
  if (route === 'GET /state') return send(response, 200, 'application/json', JSON.stringify({ sha: sha256.slice(0, 12), requests: load().requests }));
  if (route !== 'POST /message' || request.headers['content-type'] !== 'application/json') return send(response, 404, 'text/plain', 'Not found');
  let body = '';
  for await (const chunk of request) if ((body += chunk).length > 10000) return send(response, 413, 'text/plain', 'Too large');
  let message;
  try { message = JSON.parse(body); } catch { return send(response, 400, 'text/plain', 'Bad JSON'); }
  if (!Number.isInteger(message?.chatId) || !Number.isInteger(message.messageId) || typeof message.text !== 'string') return send(response, 400, 'text/plain', 'Bad message');
  const result = handleMessage(load(), { chatId: message.chatId, messageId: message.messageId, text: message.text });
  store(result.state);
  send(response, 200, 'application/json', JSON.stringify({ reply: result.reply, requests: result.state.requests }));
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}  версія ${sha256.slice(0, 12)}`));
