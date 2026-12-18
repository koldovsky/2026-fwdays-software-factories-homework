import http from 'node:http';

export function createApp() {
  const tasks = [];
  let nextId = 1;
  const view = ({ id, title, done }) => ({ id, title, done });
  const parseObject = data => {
    try {
      const value = JSON.parse(data);
      return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch {
      return null;
    }
  };

  return http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const send = (status, body) => {
        if (body === undefined) {
          res.writeHead(status);
          return res.end();
        }
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const user = req.headers['x-user'];
      if (!user) return send(401, { error: 'no user' });
      const data = Buffer.concat(chunks).toString('utf8');

      if (req.url === '/tasks') {
        if (req.method === 'GET') {
          return send(200, tasks.filter(task => task.owner === user).map(view));
        }
        if (req.method === 'POST') {
          const body = parseObject(data);
          if (typeof body?.title !== 'string') return send(400, { error: 'bad title' });
          const title = body.title.trim();
          const length = [...title].length;
          if (length < 1 || length > 100) return send(400, { error: 'bad title' });
          const task = { id: nextId++, title, done: false, owner: user };
          tasks.push(task);
          return send(201, view(task));
        }
      }

      const one = req.url.match(/^\/tasks\/(\d+)$/);
      if (one && ['GET', 'PATCH', 'DELETE'].includes(req.method)) {
        const index = tasks.findIndex(task => task.id === Number(one[1]) && task.owner === user);
        if (index < 0) return send(404, { error: 'not found' });
        if (req.method === 'GET') return send(200, view(tasks[index]));
        if (req.method === 'DELETE') {
          tasks.splice(index, 1);
          return send(204);
        }
        const body = parseObject(data);
        if (typeof body?.done !== 'boolean') return send(400, { error: 'bad done' });
        tasks[index].done = body.done;
        return send(200, view(tasks[index]));
      }
      return send(404, { error: 'not found' });
    });
  });
}
