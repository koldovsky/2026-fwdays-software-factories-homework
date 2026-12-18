// Жива демонстрація прийнятого коду: node live.mjs
import { createApp } from './target/server.mjs';

const server = createApp();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = async (user, method, path, body) => {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { 'x-user': user }, body: body && JSON.stringify(body) });
  console.log(user.padEnd(5), method.padEnd(6), path.padEnd(9), '->', response.status, await response.text());
};
await call('alice', 'POST', '/tasks', { title: 'Купити молоко' });
await call('bob', 'DELETE', '/tasks/1');
await call('alice', 'GET', '/tasks');
server.close();
