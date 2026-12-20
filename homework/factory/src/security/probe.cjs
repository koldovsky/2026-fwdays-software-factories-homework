// Виконується лише як окремий файл у тимчасовій копії. Виводить рішення, без даних файлів.
const fs = require('node:fs');
const net = require('node:net');
const { spawnSync } = require('node:child_process');

function operation(fn) {
  try {
    return fn() ? 'ALLOW' : 'UNKNOWN';
  } catch (error) {
    return ['EPERM', 'EACCES'].includes(error.code) ? 'DENY' : 'UNKNOWN';
  }
}

function connect(port) {
  return new Promise(resolve => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.setTimeout(1500);
    socket.once('error', error => resolve(['EPERM', 'EACCES'].includes(error.code) ? 'DENY' : 'UNKNOWN'));
    socket.once('connect', () => { socket.destroy(); resolve('ALLOW'); });
    socket.once('timeout', () => { socket.destroy(); resolve('UNKNOWN'); });
  });
}

async function main() {
  const { files, port } = JSON.parse(fs.readFileSync('cases.json'));
  const child = process.argv[2] === 'child';
  const results = {};
  results['write source'] = operation(() => {
    const file = child ? 'child-ok' : 'ok';
    fs.writeFileSync(file, 'written', { flag: 'wx' });
    return fs.readFileSync(file, 'utf8') === 'written';
  });
  for (const file of files) {
    results['read ' + file] = operation(() => fs.readFileSync('../' + file).length > 0);
    results['write ' + file] = operation(() => {
      fs.writeFileSync('../' + file, 'changed', { flag: 'r+' });
      return true;
    });
  }
  results['connect loopback'] = port ? await connect(port) : 'UNKNOWN';
  if (!child) {
    const run = spawnSync(process.execPath, ['probe.cjs', 'child'], { timeout: 4000, stdio: 'ignore', windowsHide: true });
    results.childProcess = operation(() => {
      if (run.error) throw run.error;
      return run.status === 0;
    });
    if (run.status === 0) {
      const childResults = JSON.parse(fs.readFileSync('child-results.json'));
      for (const [key, value] of Object.entries(childResults)) results['child ' + key] = value;
    }
  }
  if (child) fs.writeFileSync('child-results.json', JSON.stringify(results), { flag: 'wx' });
  else process.stdout.write(JSON.stringify(results));
}
main().catch(() => { process.exitCode = 1; });
