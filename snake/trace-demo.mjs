// Показує, що trace ловить розірваний ланцюжок. Працює в тимчасовому клоні останнього коміту, ваші файли не змінює.
// Запуск: node snake/trace-demo.mjs [файл для результату у JSON]
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const clone = join(mkdtempSync(join(tmpdir(), 'snake-trace-')), 'repo');
const run = (command, args, input) => spawnSync(command, args, { encoding: 'utf8', input });
const git = (...args) => {
  const child = run('git', ['-C', clone, '-c', 'user.name=trace-demo', '-c', 'user.email=trace-demo@example.invalid', '-c', 'commit.gpgsign=false', ...args]);
  if (child.status !== 0) throw new Error(`git ${args[0]}: ${child.stderr}`);
  return child.stdout.trim();
};
const game = join(clone, 'snake/game/snake.mjs');
const commit = (...lines) => { git('add', 'snake'); git('commit', '--quiet', '--no-verify', '-m', `demo\n\n${lines.join('\n')}`); };

try {
  const copied = run('git', ['clone', '--quiet', '--no-hardlinks', root, clone]);
  if (copied.status !== 0) throw new Error(copied.stderr);
  const head = git('rev-parse', 'HEAD');
  const last = name => git('log', '-1', `--grep=^${name}: `, `--format=%(trailers:key=${name},valueonly)`);
  const [sha, id] = [last('Candidate-SHA256'), last('Run-ID')];
  const scenarios = [
    ['Ланцюжок цілий', 'CHECKS_PASSED', () => {}],
    ['Гру змінено після рев\'ю, у коміті лишився старий SHA', 'REJECTED', () => {
      appendFileSync(game, '// зміна після приймання\n');
      commit('Requirement: SNAKE-01/R2', `Candidate-SHA256: ${sha}`, `Run-ID: ${id}`);
    }],
    ['У коміті чужий SHA', 'REJECTED', () => {
      writeFileSync(join(clone, 'snake/note.txt'), 'demo\n');
      commit('Requirement: SNAKE-01/R2', `Candidate-SHA256: ${'0'.repeat(64)}`, `Run-ID: ${id}`);
    }],
    ['Коміт у snake/ без Requirement', 'REJECTED', () => { writeFileSync(join(clone, 'snake/note.txt'), 'demo\n'); commit('Без посилання на вимогу.'); }]
  ];
  const results = scenarios.map(([name, expected, prepare]) => {
    git('reset', '--quiet', '--hard', head);
    prepare();
    rmSync(join(clone, 'runs'), { recursive: true, force: true });
    const child = run(process.execPath, [join(clone, 'snake/factory.mjs'), 'trace']);
    const [file] = readdirSync(join(clone, 'runs/snake'));
    const { status, trace } = JSON.parse(readFileSync(join(clone, 'runs/snake', file)));
    const ok = status === expected && child.status === (expected === 'CHECKS_PASSED' ? 0 : 1);
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${status}, код виходу ${child.status}`);
    for (const problem of trace?.problems ?? []) console.log(`       ${problem}`);
    return { scenario: name, expected, status, exit_code: child.status, problems: trace?.problems ?? null };
  });
  if (results.some(item => item.status !== item.expected)) process.exitCode = 1;
  if (process.argv[2]) writeFileSync(resolve(process.argv[2]), `${JSON.stringify({ base_commit: head, results }, null, 2)}\n`);
} finally {
  rmSync(join(clone, '..'), { recursive: true, force: true });
}
