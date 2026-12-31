// The event log of one run. Only known fields are written, so nothing else can reach the evidence by accident.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

const FIELDS = ['run', 'task', 'stage', 'role', 'status', 'digest', 'passed', 'total', 'ms', 'cents', 'target'];

export function createLog(file, base) {
  mkdirSync(dirname(file), { recursive: true });
  return event => {
    const all = { ...base, ...event };
    const known = Object.fromEntries(FIELDS.filter(name => all[name] !== undefined).map(name => [name, all[name]]));
    appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...known }) + '\n');
  };
}

// A lost log is an empty log: the stages in it are then missing by name.
export const readEvents = file => existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];

// The stages that a report claims, minus the stages that left an event.
export function missingStages(events, { mode, gates }) {
  const admitted = ['check', 'run'].includes(mode) ? ['admit'] : [];
  const stages = [...admitted, 'maker', 'snapshot', ...gates.map(gate => `gate:${gate.name}`), 'verdict'];
  return stages.filter(stage => !events.some(event => event.stage === stage));
}
