// A stand-in for the `claude` binary, for tests and drills: it runs through the real
// launcher and costs nothing. Use: node stand-in-cli.mjs <plan file> ...arguments of the CLI.
// Plan: {"version", "loggedIn", "launches": [{"files", "sleepMs", "stdout", "exitCode"}]},
// one entry of "launches" per -p call. Every -p call adds one line to <plan file>.log.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const [planFile, ...args] = process.argv.slice(2);
const plan = JSON.parse(readFileSync(planFile, 'utf8'));

if (args.includes('--version')) {
  process.stdout.write(`${plan.version} (stand-in)\n`);
} else if (args[0] === 'auth') {
  process.exitCode = plan.loggedIn === true ? 0 : 1;
} else if (args.includes('-p')) {
  const log = `${planFile}.log`;
  const number = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0;
  appendFileSync(log, `${JSON.stringify({ args, env: Object.keys(process.env).sort(), prompt: readFileSync(0, 'utf8') })}\n`);
  const entry = plan.launches?.[number];
  if (!entry) {
    process.exitCode = 70;
  } else {
    for (const [name, text] of Object.entries(entry.files ?? {})) {
      mkdirSync(dirname(name), { recursive: true });
      writeFileSync(name, text);
    }
    if (entry.sleepMs) await new Promise(done => setTimeout(done, entry.sleepMs));
    process.stdout.write(entry.stdout ?? '');
    process.exitCode = entry.exitCode ?? 0;
  }
} else {
  process.exitCode = 64;
}
