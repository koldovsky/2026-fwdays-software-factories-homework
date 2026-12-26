// Єдиний вихід агента в мережу: пропускає лише CONNECT на Claude API.
import { createServer } from 'node:http';
import { connect } from 'node:net';

const ALLOWED = new Set(['api.anthropic.com:443']);

const server = createServer((request, response) => response.writeHead(403).end());

server.on('connect', (request, client, head) => {
  client.on('error', () => {});
  if (!ALLOWED.has(request.url)) return client.end('HTTP/1.1 403 Forbidden\r\n\r\n');

  const [host, port] = request.url.split(':');
  const upstream = connect(Number(port), host, () => {
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    upstream.write(head);
    upstream.pipe(client);
    client.pipe(upstream);
  });
  upstream.on('error', () => client.destroy());
  client.on('close', () => upstream.destroy());
});

server.listen(Number(process.env.PORT ?? 3128), () => console.log(server.address().port));
