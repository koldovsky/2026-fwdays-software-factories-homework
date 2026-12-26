// Проксі агента пускає лише на Claude API. Тут перевіряються відмови: їм не потрібна мережа.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { connect } from 'node:net';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('проксі відмовляє всім адресам, крім Claude API', async (t) => {
  const proxy = spawn(process.execPath, [fileURLToPath(new URL('proxy.mjs', import.meta.url))],
    { env: { ...process.env, PORT: '0' } });
  t.after(() => proxy.kill());
  const [line] = await once(proxy.stdout, 'data');
  const port = Number(String(line).trim());

  const status = (request) => new Promise((done, fail) => {
    const socket = connect(port, '127.0.0.1', () => socket.write(request));
    socket.once('data', (data) => {
      socket.destroy();
      done(String(data).split('\r\n')[0]);
    });
    socket.on('error', fail);
  });
  for (const target of ['example.com:443', 'api.anthropic.com:80', 'api.anthropic.com.evil.test:443']) {
    assert.match(await status(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`), / 403/);
  }
  assert.match(await status('GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\n\r\n'), / 403/);
});
