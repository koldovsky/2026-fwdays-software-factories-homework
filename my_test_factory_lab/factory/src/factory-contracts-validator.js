function ensure(condition, message) {
    if (!condition) throw new TypeError(message);
}

const text = v => typeof v === 'string' && v.trim().length > 0;
const list = v => Array.isArray(v) && v.length > 0;
const unique = v => new Set(v).size === v.length;
const id = v => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(v);
const timeout = v => Number.isInteger(v) && v > 0 && v <= 600000;

export function validateProfile(profile) {
    ensure(profile?.schemaVersion === 1 && id(profile.id), 'Invalid profile identity');
    ensure(text(profile.description), 'Invalid profile description');
    ensure(list(profile.instructions) && profile.instructions.every(text), 'Invalid instructions');
    ensure(list(profile.requiredCheckKinds) && unique(profile.requiredCheckKinds) &&
        profile.requiredCheckKinds.every(k => k === 'command'), 'Invalid check kinds');
    return profile;
}

export function validateTask(task, profile) {
    validateProfile(profile);
    ensure(task?.schemaVersion === 1 && id(task.id), 'Invalid task identity');
    ensure(task.profile === profile.id, 'Task/profile mismatch');
    ensure(text(task.title) && text(task.intent), 'Invalid task description');
    ensure(list(task.checks) && task.checks.length === 1, 'Exactly one check required');
    const check = task.checks[0];
    ensure(id(check?.id) && check.kind === 'command', 'Invalid check');
    ensure(list(check.argv) && check.argv.every(text), 'Invalid argv');
    ensure(list(check.expectedCases) && check.expectedCases.every(id) &&
        unique(check.expectedCases), 'Invalid expected cases');
    ensure(timeout(check.timeoutMs), 'Invalid check timeout');
    ensure(list(task.requirements), 'Missing requirements');
    for (const r of task.requirements) {
        ensure(id(r?.id) && text(r.description), 'Invalid requirement');
        ensure(list(r.checkIds) && unique(r.checkIds) &&
            r.checkIds.every(v => v === check.id), 'Unknown check reference');
    }
    ensure(unique(task.requirements.map(r => r.id)), 'Duplicate requirements');
    ensure(Number.isInteger(task.budget?.maxAttempts) &&
        task.budget.maxAttempts >= 1 && task.budget.maxAttempts <= 2, 'Invalid attempt budget');
    ensure(timeout(task.budget.agentTimeoutMs), 'Invalid agent timeout');
    return task;
}

export function validateResult(result, expectedCases, exitCode) {
    ensure(list(expectedCases) && expectedCases.every(id) &&
        unique(expectedCases), 'Invalid expected cases');
    ensure(list(result?.cases), 'Missing result cases');
    ensure(result.cases.every(c => id(c?.id) &&
        ['passed', 'failed'].includes(c.status)), 'Invalid case result');
    const ids = result.cases.map(c => c.id);
    ensure(unique(ids) && ids.length === expectedCases.length &&
        expectedCases.every(v => ids.includes(v)), 'Case coverage mismatch');
    const passed = result.cases.every(c => c.status === 'passed');
    ensure(result.status === (passed ? 'passed' : 'failed'), 'Conflicting verdict');
    ensure(Number.isInteger(exitCode) && (!passed || exitCode === 0), 'Invalid exit code');
    return result;
}