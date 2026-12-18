import http from 'node:http';

const reply = (res, status, body) => {
  if (body === undefined) { res.writeHead(status); res.end(); return; }
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const view = ({ id, title, done }) => ({ id, title, done });
const parseObject = text => {
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
  } catch { return undefined; }
};
const cleanTitle = value => {
  if (typeof value !== 'string') return null;
  const title = value.trim();
  return title.length >= 1 && title.length <= 100 ? title : null;
};

export function createApp() {
  const tasks = new Map();
  let nextId = 1;

  function handle(req, res, text) {
    const user = String(req.headers['x-user'] ?? '').trim();
    if (!user) return reply(res, 401, { error: 'X-User required' });
    const path = new URL(req.url, 'http://localhost').pathname;
    const one = path.match(/^\/tasks\/([1-9]\d*)$/);

    if (path === '/tasks' && req.method === 'POST') {
      const title = cleanTitle(parseObject(text)?.title);
      if (title === null) return reply(res, 400, { error: 'invalid title' });
      const task = { id: nextId++, title, done: false, owner: user };
      tasks.set(task.id, task);
      return reply(res, 201, view(task));
    }
    if (path === '/tasks' && req.method === 'GET') {
      return reply(res, 200, [...tasks.values()].filter(task => task.owner === user).map(view));
    }
    if (one && ['GET', 'PATCH', 'DELETE'].includes(req.method)) {
      const task = tasks.get(Number(one[1]));
      if (!task || (task.owner !== user && req.method !== 'DELETE')) return reply(res, 404, { error: 'not found' });
      if (req.method === 'GET') return reply(res, 200, view(task));
      if (req.method === 'DELETE') { tasks.delete(task.id); return reply(res, 204); }
      const done = parseObject(text)?.done;
      if (typeof done !== 'boolean') return reply(res, 400, { error: 'done must be boolean' });
      task.done = done;
      return reply(res, 200, view(task));
    }
    return reply(res, 404, { error: 'not found' });
  }

  return http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      try { handle(req, res, Buffer.concat(chunks).toString('utf8')); }
      catch { reply(res, 500, { error: 'internal' }); }
    });
  });
}
