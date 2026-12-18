import http from 'node:http';

export function createApp() {
  const tasks = [];
  return http.createServer((req, res) => {
    let data = '';
    req.on('data', chunk => (data += chunk));
    req.on('end', () => {
      const send = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(body === undefined ? undefined : JSON.stringify(body));
      };
      if (!req.headers['x-user']) return send(401, { error: 'no user' });
      const one = req.url.match(/^\/tasks\/(\d+)$/);
      if (req.method === 'POST' && req.url === '/tasks') {
        const { title } = JSON.parse(data);
        const task = { id: tasks.length + 1, title, done: false };
        tasks.push(task);
        return send(201, task);
      }
      if (req.method === 'GET' && req.url === '/tasks') return send(200, tasks);
      if (one) {
        const index = tasks.findIndex(task => task.id === Number(one[1]));
        if (index < 0) return send(404, { error: 'not found' });
        if (req.method === 'GET') return send(200, tasks[index]);
        if (req.method === 'PATCH') {
          tasks[index].done = JSON.parse(data).done;
          return send(200, tasks[index]);
        }
        if (req.method === 'DELETE') {
          tasks.splice(index, 1);
          res.writeHead(204);
          return res.end();
        }
      }
      return send(404, { error: 'not found' });
    });
  });
}
