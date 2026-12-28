// Два рівні для продукту цілком. Окрема команда, не частина factory.mjs build.
// node checker/pipeline.mjs [індексатор]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { digest, runGates } from './gates.mjs';

const path = name => fileURLToPath(new URL(name, import.meta.url));
const json = name => JSON.parse(readFileSync(path(name), 'utf8'));

// Сценарій користувача: абзаци, відступи, емодзі та короткий кінець.
const TEXT = 'Перший абзац.\n\n  Другий з відступом 😀 і  подвійним пробілом.\nКінець';
const SIZE = 10, OVERLAP = 3;

function endToEnd(indexer) {
  const folder = mkdtempSync(join(tmpdir(), 'pipeline-'));
  try {
    const input = join(folder, 'input.txt'), output = join(folder, 'index.jsonl');
    writeFileSync(input, TEXT);
    const child = spawnSync(process.execPath, [indexer, input, output, SIZE, OVERLAP], { encoding: 'utf8', timeout: 10000 });
    if (child.status !== 0 || !existsSync(output)) return { status: 'NO_RESULT', detail: 'індекс не створено' };
    const records = readFileSync(output, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    // Очікування — сам вхідний текст, а не результат chunk().
    const restored = records.map(({ text }, index) => index ? Array.from(text).slice(OVERLAP).join('') : text).join('');
    return restored === TEXT ? { status: 'PASS', detail: `${records.length} записів, текст відновлено повністю` }
      : { status: 'FAIL', detail: `текст з індексу не збігається з файлом: ${Array.from(restored).length} символів замість ${Array.from(TEXT).length}` };
  } catch (error) {
    return { status: 'NO_RESULT', detail: `індекс не читається: ${error.name}` };
  } finally { rmSync(folder, { recursive: true }); }
}

export function verify(indexer) {
  const unit = runGates(path('../release/chunk.mjs'), json('../contract/public.json'), json('holdout.sample.json'));
  const layers = [{ name: 'unit', status: unit.verdict === 'GATES_PASSED' ? 'PASS' : unit.verdict === 'REJECTED' ? 'FAIL' : 'NO_RESULT',
    detail: unit.gates.map(gate => `${gate.name} ${gate.passed ?? '?'}/${gate.total}`).join(' · ') }];
  if (layers[0].status === 'PASS') layers.push({ name: 'end-to-end', ...endToEnd(indexer) });
  const last = layers.at(-1);
  return { verdict: { PASS: 'PASSED', FAIL: 'REJECTED', NO_RESULT: 'NOT_EARNED' }[last.status], reason: last.detail, layers,
    chunkSha256: digest(readFileSync(path('../release/chunk.mjs'))), indexerSha256: digest(readFileSync(indexer)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const indexer = resolve(process.argv[2] ?? path('../app/index.mjs'));
  const report = verify(indexer);
  console.log(`${report.verdict} · chunk ${report.chunkSha256.slice(0, 12)} · індексатор ${report.indexerSha256.slice(0, 12)}`);
  for (const layer of report.layers) console.log(`  ${layer.name}: ${layer.status} · ${layer.detail}`);
  if (report.verdict !== 'PASSED') process.exitCode = 1;
}
