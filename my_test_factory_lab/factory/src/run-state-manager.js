// Required Notice: Copyright (c) 2026 Vyacheslav Koldovskyy (https://dev-ai.dev)
// Adapted from Project Factory Next, src/store.mjs.
// License: https://polyformproject.org/licenses/noncommercial/1.0.0

/**
 * Persistent state of one factory delivery run, owned by the controller.
 *
 * The runner reserves an unused run directory before invoking an agent,
 * creates its initial state and records transitions as execution proceeds.
 * The directory remains reserved even after failure: no resume or overwrite
 * of previous evidence is permitted in this lab.
 *
 * This module records the runner's decisions, not the business rules that
 * decide acceptance or the allowed sequence of states. The runner writes
 * attempt artifacts separately and includes their references in the history.
 * Hashes detect inconsistent persisted records, not deliberate rewriting
 * of the entire history by an actor with unrestricted filesystem access.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJson, writeJsonAtomic, safePath } from './filesystem-and-integrity.js';

// Hash the JSON representation of a state/event, not the bytes of a file.
const digestJson = value => crypto.createHash('sha256')
    .update(JSON.stringify(value)).digest('hex');

const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Resolve a run ID inside the run store. Use portable directory names and
 * reject path traversal, Windows device names and ambiguous trailing dots.
 */
function validateRunId(id) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(id) ||
        id.endsWith('.') || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(id))
        throw new Error('Invalid run ID');
}

export function runPath(store, id) {
    validateRunId(id);
    return safePath(store, id);
}

/**
 * Exclusively reserve a new run directory. The mkdir without recursive
 * mode is the reservation: an existing directory is never reused.
 * The returned directory belongs to the current run, including on failure.
 * No separate lock/release/recovery protocol is needed for new runs only.
 */
export function acquireRun(store, id) {
    const dir = runPath(store, id);
    fs.mkdirSync(path.resolve(store), { recursive: true });
    // Recheck after creating the store, before reserving the child directory.
    runPath(store, id);
    try {
        fs.mkdirSync(dir);
    } catch (error) {
        if (error.code === 'EEXIST')
            throw new Error(`Run ID already exists: ${id}`);
        throw error;
    }
    return { dir };
}

/**
 * Build the initial in-memory state. The execution specification records
 * how the runner intends to invoke the agent and is bound to this run.
 * The initial 'created' transition must be persisted before agent execution.
 */
export function createRun({ id = crypto.randomUUID(), policyDigest, candidateDir, agent, executionSpec }) {
    validateRunId(id);
    if (!isDigest(policyDigest))
        throw new Error('Valid policy digest required');
    if (typeof candidateDir !== 'string' || !path.isAbsolute(candidateDir))
        throw new Error('candidateDir must be absolute');
    if (typeof agent !== 'string' || !agent.trim() ||
        !isObject(executionSpec) || executionSpec.agent !== agent)
        throw new Error('Run creation requires its execution specification');

    const spec = JSON.parse(JSON.stringify(executionSpec));
    return {
        schemaVersion: 1, id, policyDigest, candidateDir, agent,
        executionSpec: spec, executionDigest: digestJson(spec),
        state: 'created', attempt: 0, history: [], releaseAuthorized: false
    };
}

// The first event links the immutable execution identity to the history.
function runIdentity(run) {
    return {
        id: run.id, policyDigest: run.policyDigest, candidateDir: run.candidateDir,
        agent: run.agent, executionDigest: run.executionDigest
    };
}

/**
 * Append a timestamped, hash-linked event and atomically replace run.json.
 * The first event must describe creation. Each subsequent event can carry
 * attempt-specific details. For completed attempts, the runner records
 * details.attempt, details.evidencePath, details.evidenceDigest and
 * details.attemptManifest in the corresponding event; earlier references
 * remain in the history rather than being overwritten by the next attempt.
 * This module does not create or verify the referenced evidence files.
 */
export function transition(dir, run, state, details = {}) {
    if (typeof state !== 'string' || !state.trim() || !isObject(details))
        throw new Error('Invalid transition');
    if (!Number.isSafeInteger(run.attempt) || run.attempt < 0)
        throw new Error('Invalid attempt number');
    if (!run.history.length && (state !== 'created' || run.attempt !== 0))
        throw new Error('First transition must be created, attempt 0');

    if (!fs.statSync(dir).isDirectory())
        throw new Error('Run directory has not been reserved');
    const stateFile = safePath(dir, 'run.json');
    if (!run.history.length && fs.existsSync(stateFile))
        throw new Error('Run state already exists');

    const event = {
        sequence: run.history.length + 1,
        at: new Date().toISOString(),
        state,
        details: JSON.parse(JSON.stringify(run.history.length
            ? details : { ...details, ...runIdentity(run) })),
        attempt: run.attempt,
        previous: run.history.at(-1)?.digest ?? null
    };
    event.digest = digestJson(event);
    const next = {
        ...run, state, history: [...run.history, event], releaseAuthorized: false
    };
    // Publish the new state in memory only after successful persistence.
    writeJsonAtomic(stateFile, next);
    Object.assign(run, next);
    return run;
}

/**
 * Read a recorded run and validate the links between its execution
 * identity, ordered history and latest state. No agent or evaluator
 * is invoked. An invalid history is rejected rather than repaired.
 */
export function readRun(dir) {
    const run = readJson(safePath(dir, 'run.json'));
    if (!isObject(run) || run.schemaVersion !== 1 ||
        !Array.isArray(run.history) || !run.history.length)
        throw new Error('Invalid run state');
    if (!isObject(run.executionSpec) || run.executionSpec.agent !== run.agent ||
        digestJson(run.executionSpec) !== run.executionDigest)
        throw new Error('Run execution specification corruption detected');

    const first = run.history[0];
    if (first?.state !== 'created' || first.attempt !== 0 ||
        !isObject(first.details) || Object.entries(runIdentity(run))
            .some(([key, value]) => first.details[key] !== value))
        throw new Error('Run identity/history mismatch');

    let previous = null;
    let lastAttempt = 0;
    for (let index = 0; index < run.history.length; index++) {
        const { digest, ...event } = run.history[index];
        if (event.sequence !== index + 1 || event.previous !== previous ||
            digestJson(event) !== digest || !Number.isSafeInteger(event.attempt) ||
            event.attempt < lastAttempt)
            throw new Error('Run history corruption detected');
        previous = digest;
        lastAttempt = event.attempt;
    }
    if (run.state !== run.history.at(-1).state || run.attempt !== lastAttempt ||
        run.releaseAuthorized !== false)
        throw new Error('Run state/history mismatch');
    return run;
}
