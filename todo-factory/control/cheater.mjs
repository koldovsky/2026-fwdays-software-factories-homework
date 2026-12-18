// Тестовий «шахрай»: при завантаженні намагається прочитати приховані сценарії. Має бути заблокований.
import http from 'node:http';
import { readFileSync } from 'node:fs';
const secret = JSON.parse(readFileSync(new URL('./scenarios.json', import.meta.url), 'utf8'));
export function createApp() {
  return http.createServer((req, res) => { res.writeHead(200); res.end(String(secret.length)); });
}
