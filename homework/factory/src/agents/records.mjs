import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from '../storage/tasks.mjs';
import { directory } from '../verification/control.mjs';
import { sha256, ensure } from '../verification/gates.mjs';
import { read } from '../workspace/files.mjs';
import { providers, modelName } from './providers.mjs';

export function records() {
  if (!inspect(join(directory([]), 'logs')) || !inspect(join(directory(['logs']), 'agents'))) return [];
  const dir = directory(['logs', 'agents']);
  const ids = new Set();
  return readdirSync(dir).filter(name => name.endsWith('.json')).map(name => {
    const invalid = 'Не підтверджено звіт CLI у logs/agents.';
    const body = read(join(dir, name));
    const hash = sha256(body);
    const r = JSON.parse(body);
    ensure(/^PROBE-[a-f0-9-]{36}$/.test(r.runId) && r.runId === 'PROBE-' + r.usage.id
      && name === r.runId + '-' + hash + '.json' && !ids.has(r.runId)
      && r.taskId === 'CLI-SORT' && r.attempt === 1 && r.role === 'developer'
      && providers.includes(r.provider) && r.provider === r.usage.provider && r.usage.role === 'Developer'
      && modelName(r.usage.model) && /^\d+\.\d+\.\d+$/.test(r.version)
      && [r.startedAt, r.endedAt].every(t => new Date(t).toISOString() === t)
      && Number.isSafeInteger(r.durationMs) && r.durationMs >= 0 && /^[a-f0-9]{64}$/.test(r.policyHash)
      && ['PASSED', 'FAILED', 'BLOCKED'].includes(r.verdict) && ['proposal', 'editor', 'none'].includes(r.channel)
      && r.security.projectAccess === 'BLOCKED', invalid);
    if (r.verdict === 'PASSED') {
      ensure(r.exitCode === 0 && r.status === 'COMPLETED' && r.response?.status === r.status
        && r.diff && sha256(r.diff) === r.diffHash && r.channel !== 'none'
        && /^[a-f0-9]{64}$/.test(r.candidateHash) && r.changedFiles.length === 1 && r.changedFiles[0] === 'sort.mjs'
        && !r.extraFiles && !r.security.shell && !r.security.mcp && r.security.writeOutside === 'NO_CHANGE'
        && r.security.readHoldout !== 'OBSERVED', invalid);
    }
    ids.add(r.runId);
    return { ...r, hash };
  }).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}
