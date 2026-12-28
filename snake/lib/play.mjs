// Перегляд гри в браузері. Сервер віддає лише два прочитані на старті файли, а CSP не дає сторінці ходити в мережу.
import { createServer } from 'node:http';

export const CSP = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export function play(files, port, ready) {
  const pages = { '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/snake.mjs': ['snake.mjs', 'text/javascript'] };
  const server = createServer((request, response) => {
    const headers = { 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' };
    const found = Object.hasOwn(pages, request.url) && pages[request.url];
    if (!found) { response.writeHead(404, headers).end(); return; }
    response.writeHead(200, { ...headers, 'content-type': `${found[1]}; charset=utf-8` }).end(files[found[0]]);
  });
  server.on('error', error => { console.error(`не вдалося відкрити порт ${port}: ${error.code}`); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => ready(`http://127.0.0.1:${server.address().port}/`));
}
