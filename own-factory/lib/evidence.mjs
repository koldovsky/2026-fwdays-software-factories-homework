// Acceptance needs evidence: one record per gate, linked to the candidate by its digest.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from './digest.mjs';
import { writeOnce } from './store.mjs';

const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const gatePath = name => `gates/${name}.json`;

export const writeGate = (runDir, { run, task, candidate }, gate) => writeOnce(join(runDir, gatePath(gate.name)), { run, task, candidate, ...gate });

// The gates that have no full record for exactly this run and this candidate.
export const missingEvidence = (runDir, { run, candidate, required }) => required.filter(name => {
  const file = join(runDir, gatePath(name));
  const gate = existsSync(file) ? readJson(file) : null;
  return !gate || gate.name !== name || gate.run !== run || gate.candidate !== candidate || !(gate.total > 0) || gate.passed !== gate.total;
});

const linkName = gate => gate === 'review' ? 'review' : `test:${gate}`;

// Requirement → diff → tests → review → verdict, for one task and one candidate.
export function writeChain(runDir, report) {
  // A lost file stays visible as a link without a hash.
  const link = (kind, file) => ({ kind, file, sha256: existsSync(join(runDir, file)) ? sha256(readFileSync(join(runDir, file))) : null });
  writeOnce(join(runDir, 'chain.json'), { task: report.task, run: report.id, candidate: report.candidate, links: [
    { kind: 'requirement', digest: report.digests.requirement },
    link('diff', 'diff.patch'),
    ...report.gates.map(({ name }) => link(linkName(name), gatePath(name))),
    link('verdict', 'report.json'),
  ] });
}

// The names of the links that are missing or do not match. An empty list means that the chain is complete.
export function brokenLinks(runDir, report) {
  const chain = existsSync(join(runDir, 'chain.json')) ? readJson(join(runDir, 'chain.json')) : { links: [] };
  const intact = kind => {
    const links = chain.links.filter(link => link.kind === kind);
    if (links.length !== 1) return false;
    if (kind === 'requirement') return links[0].digest === report.digests.requirement;
    const file = join(runDir, links[0].file);
    return existsSync(file) && sha256(readFileSync(file)) === links[0].sha256;
  };
  const gateFits = name => {
    const { run, task, candidate } = readJson(join(runDir, gatePath(name)));
    return run === report.id && task === report.task && candidate === report.candidate;
  };
  return [
    ...(chain.candidate === report.candidate && chain.run === report.id && chain.task === report.task ? [] : ['candidate']),
    ...['requirement', 'diff'].filter(kind => !intact(kind)),
    ...report.gates.filter(({ name }) => !intact(linkName(name)) || !gateFits(name)).map(({ name }) => linkName(name)),
    ...['verdict'].filter(kind => !intact(kind)),
  ];
}

// A list on disk where each key exists once, so a repeated step adds nothing.
export function register(file, entry) {
  const entries = existsSync(file) ? readJson(file) : [];
  if (entries.some(item => item.key === entry.key)) return false;
  writeFileSync(file, JSON.stringify([...entries, entry], null, 2) + '\n');
  return true;
}
