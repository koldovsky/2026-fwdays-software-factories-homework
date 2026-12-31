// Applies each control fault to a copy of the repository and compares what the real controller did with what it had to do.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { createFixture } from './fixture.mjs';

const GROUP_SIZES = [3, 4, 3, 7, 4, 4, 3, 3, 4];
const PRINCIPLES = GROUP_SIZES.flatMap((size, group) => Array.from({ length: size }, (_, index) => `${group + 1}.${index + 1}`));
const PARALLEL = 6;

async function runCase({ name, run, expected }, repo) {
  const copy = createFixture(repo);
  try {
    const observed = await run(copy);
    // `kept` is evidence for the reader, for example the findings of a live reviewer. It is not compared.
    const { kept, ...facts } = observed;
    return { name, pass: isDeepStrictEqual(facts, expected), expected, observed: facts, ...(kept ? { kept } : {}) };
  } catch (error) {
    // Paths name this machine, so they stay out of the record.
    const observed = [[copy.base, '<copy>'], [repo, '<repo>'], [homedir(), '<home>']].reduce((text, [path, name]) => text.replaceAll(path, name), String(error.message));
    return { name, pass: false, expected, observed };
  } finally { copy.remove(); }
}

async function inParallel(jobs, limit) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: limit }, async () => { while (next < jobs.length) { const index = next++; results[index] = await jobs[index](); } }));
  return results;
}

export async function prove({ repo, ids, live = false, recordDir, commit, dirty }) {
  const guardDir = join(repo, 'own-factory', 'guards');
  const unknown = ids.filter(id => !PRINCIPLES.includes(id));
  if (unknown.length) throw new Error(`no such principle: ${unknown.join(', ')}`);
  const wanted = PRINCIPLES.filter(id => !ids.length || ids.includes(id));
  const present = wanted.filter(id => existsSync(join(guardDir, `${id}.mjs`)));
  const guards = await Promise.all(present.map(async id => ({ id, ...(await import(pathToFileURL(join(guardDir, `${id}.mjs`)))).default })));
  const jobs = guards.flatMap(guard => guard.cases.filter(item => live || !item.live).map(item => ({ guard, item })));
  const results = await inParallel(jobs.map(({ guard, item }) => async () => ({ id: guard.id, live: !!item.live, ...await runCase(item, repo) })), PARALLEL);

  const at = new Date().toISOString();
  const records = guards.map(({ id, title, kind, limit }) => {
    const cases = results.filter(result => result.id === id).map(({ id: _, ...rest }) => rest);
    return { id, title, kind, limit, pass: cases.every(item => item.pass), cases };
  });
  // A partial or uncommitted proof is shown, but it is not evidence.
  const recorded = !dirty && commit && !ids.length;
  const file = join(recordDir, `${commit}.json`);
  mkdirSync(recordDir, { recursive: true });
  if (recorded) writeFileSync(file, JSON.stringify({ commit, at, live, guards: records }, null, 2) + '\n');
  for (const record of records.filter(item => live && !dirty && commit && item.cases.some(({ live: paid }) => paid))) {
    writeFileSync(join(recordDir, `live-${record.id}.json`), JSON.stringify({ commit, at, ...record, cases: record.cases.filter(item => item.live) }, null, 2) + '\n');
  }

  for (const id of wanted) {
    const record = records.find(item => item.id === id);
    if (!record) { console.log(`NOT IMPLEMENTED ${id}`); continue; }
    console.log(`${record.pass ? 'PASS' : 'FAIL'} ${id} ${record.title} · ${record.kind}`);
    for (const item of record.cases) {
      const codes = item.observed.codes?.join(', ') ?? '';
      console.log(`  ${item.pass ? '✓' : '✗'} ${item.name}${codes ? ` → ${codes}` : ''}`);
      if (!item.pass) console.log(`    expected ${JSON.stringify(item.expected)}\n    observed ${JSON.stringify(item.observed)}`);
    }
  }
  const passed = records.filter(record => record.pass).length;
  console.log(`${passed} of ${records.length} guards passed · ${results.length} cases · ${recorded ? relative(process.cwd(), file) : 'not recorded: the tree has uncommitted changes or only a part was run'}`);
  return records.length > 0 && passed === records.length;
}
