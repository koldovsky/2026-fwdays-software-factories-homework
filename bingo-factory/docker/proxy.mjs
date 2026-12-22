import http from 'node:http';
import net from 'node:net';

const allowed = new Set((process.env.ALLOWED_HOSTS ?? '').split(',').filter(Boolean));
const server = http.createServer((req, res) => {
  console.log('REFUSED plain http');
  res.writeHead(403).end();
});
server.on('connect', (req, client, head) => {
  client.on('error', () => {});
  const [host, port] = req.url.split(':');
  if (!allowed.has(host) || port !== '443') {
    console.log('REFUSED', JSON.stringify(req.url.slice(0, 200)));
    return client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  }
  console.log('ALLOWED', host);
  const upstream = net.connect(443, host, () => {
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    upstream.write(head);
    upstream.pipe(client).pipe(upstream);
  });
  upstream.on('error', () => client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'));
  client.on('close', () => upstream.destroy());
});
server.listen(3128, () => console.log('READY'));
