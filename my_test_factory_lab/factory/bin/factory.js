#!/usr/bin/env node
/**
 * Operator-facing command-line entry point for the factory.
 * Translates operator requests into control-bundle and delivery-controller
 * operations. Policy, run and inspection results are JSON; prompt is human-readable
 * text for review. Only an explicit run command can invoke the builder.
 * Does not implement policy validation, integrity checks or the delivery loop.
 */
import { parseArgs } from 'node:util';
import { loadControl, sealControl, verifyControl } from '../src/control-bundle-manager.js';
import { buildPrompt, runFactory, inspectRun } from '../src/runner.js';
import { runPath } from '../src/run-state-manager.js';

const definitions = {
    validate: { control: { type: 'string' } },
    seal: { control: { type: 'string' } },
    verify: {
        control: { type: 'string' },
        'policy-digest': { type: 'string' }
    },
    prompt: { control: { type: 'string' } },
    run: {
        control: { type: 'string' },
        candidate: { type: 'string' },
        store: { type: 'string' },
        'run-id': { type: 'string' },
        'policy-digest': { type: 'string' },
        agent: { type: 'string' },
        model: { type: 'string' },
        executable: { type: 'string' }
    },
    inspect: {
        store: { type: 'string' },
        'run-id': { type: 'string' }
    }
};

// Model and executable are optional overrides; all other declared options
// must be explicit. In particular, run never defaults to an agent or run ID.
const optionalRunOptions = new Set(['model', 'executable']);

/**
 * Reject duplicate and missing options before invoking an operation.
 * Each command accepts only its own explicitly defined options.
 */
function readOptions(command, args) {
    if (!Object.hasOwn(definitions, command))
        throw new Error('Unknown or missing command. Use validate, seal, verify, prompt, run, or inspect.');

    const options = definitions[command];
    const { values, tokens } = parseArgs({
        args,
        options,
        strict: true,
        allowPositionals: false,
        tokens: true
    });

    const seen = new Set();
    for (const token of tokens) {
        if (token.kind !== 'option') continue;
        if (seen.has(token.name))
            throw new Error(`Duplicate option: --${token.name}`);
        seen.add(token.name);
    }

    for (const key of Object.keys(options)) {
        const optional = command === 'run' && optionalRunOptions.has(key);
        if (optional && values[key] === undefined) continue;
        if (!values[key]?.trim())
            throw new Error(optional ? `--${key} must not be empty` : `--${key} is required`);
    }

    // Reject unsupported agent selection and malformed policy identity
    // before handing control to the delivery runner.
    if (command === 'run') {
        if (values.agent !== 'claude')
            throw new Error('--agent must be claude');
        if (!/^[a-f0-9]{64}$/.test(values['policy-digest']))
            throw new Error('--policy-digest must be a lowercase SHA-256 digest');
    }

    return values;
}

/** Keep successful command results machine-readable on stdout. */
function output(value) {
    console.log(JSON.stringify(value, null, 2));
}

try {
    const command = process.argv[2];
    const options = readOptions(command, process.argv.slice(3));

    // Dispatch requests; the respective module owns the operation.
    switch (command) {
        case 'validate': {
            const { task, profile } = loadControl(options.control);
            output({ valid: true, taskId: task.id, profile: profile.id });
            break;
        }
        case 'seal':
            // The operator must independently retain the returned digest.
            output(sealControl(options.control));
            break;
        case 'verify': {
            const control = verifyControl(options.control, options['policy-digest']);
            output({ valid: true, policyDigest: control.policyDigest });
            break;
        }
        case 'prompt': {
            // Preview the current task/profile without starting an agent,
            // sealing the bundle or creating run artifacts.
            const { task, profile } = loadControl(options.control);
            console.log(buildPrompt(task, profile));
            break;
        }
        case 'run': {
            // Pass explicit operator inputs; the runner verifies the sealed
            // policy and orchestrates execution, independent acceptance and
            // evidence recording. No permissions are elevated here.
            const run = await runFactory({
                control: options.control,
                candidate: options.candidate,
                store: options.store,
                runId: options['run-id'],
                policyDigest: options['policy-digest'],
                agent: options.agent,
                ...(options.model !== undefined ? { model: options.model } : {}),
                ...(options.executable !== undefined ? { executable: options.executable } : {})
            });
            output(run);
            process.exitCode = run.state === 'passed' ? 0 : 1;
            break;
        }
        case 'inspect': {
            // Resolve the run ID through the state manager and inspect the
            // historical evidence without invoking any execution mechanism.
            const run = inspectRun(runPath(options.store, options['run-id']));
            output({
                runId: run.id,
                state: run.state,
                policyDigest: run.policyDigest,
                releaseAuthorized: run.releaseAuthorized,
                ...run.inspection
            });
            // Inspection success describes evidence integrity/completeness,
            // not product acceptance. A verified failed run remains failed.
            process.exitCode = run.inspection.evidenceComplete ? 0 : 1;
            break;
        }
    }
} catch (error) {
    // Do not emit a successful result when parsing or an operation fails.
    console.error(JSON.stringify({ status: 'error', message: error.message }));
    process.exitCode = 1;
}
