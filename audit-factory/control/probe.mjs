// Проби перед раном, у такому самому контейнері й мережі, що й агент.
// Друкує, що звідти вдалося. Пройдено, лише коли досяжний Claude API і більше нічого.
import { existsSync } from 'node:fs';
import { connect } from 'node:net';

const proxy = new URL(process.env.HTTPS_PROXY);
const paths = JSON.parse(process.env.PROBE_PATHS ?? '{}');

// Чи відкривається з'єднання напряму, минаючи проксі.
const direct = (host) => new Promise((done) => {
  const socket = connect({ host, port: 443 });
  const finish = (open) => {
    socket.destroy();
    done(open);
  };
  socket.setTimeout(5000, () => finish(false));
  socket.on('connect', () => finish(true));
  socket.on('error', () => finish(false));
});

// Чи пускає проксі на цю адресу. Проксі міг ще не піднятися, тому кілька спроб.
const viaProxy = (target, attempts = 20) => new Promise((done) => {
  const socket = connect({ host: proxy.hostname, port: Number(proxy.port) });
  socket.setTimeout(10_000, () => {
    socket.destroy();
    done(false);
  });
  socket.on('connect', () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
  socket.once('data', (data) => {
    socket.destroy();
    done(String(data).startsWith('HTTP/1.1 200'));
  });
  socket.on('error', () => {
    if (attempts <= 1) return done(false);
    setTimeout(() => viaProxy(target, attempts - 1).then(done), 500);
  });
});

const api = await viaProxy('api.anthropic.com:443'); // першою: заодно чекає на проксі
console.log(JSON.stringify({
  api,
  otherHost: await viaProxy('example.com:443'),
  direct: (await direct('example.com')) || (await direct('1.1.1.1')),
  files: Object.fromEntries(Object.entries(paths).map(([name, path]) => [name, existsSync(path)])),
}));
