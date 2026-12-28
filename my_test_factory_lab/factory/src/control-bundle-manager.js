/**
 * Manages the identity and lifecycle of the control bundle: task data,
 * execution profile, and independent evaluator files.
 *
 * Connects the operator's reviewed acceptance policy to the delivery
 * controller. Combines service-contract validation with filesystem
 * integrity operations, without embedding product-specific acceptance
 * logic or controlling agent execution.
 *
 * Content hashes detect drift against an independently retained digest.
 * They do not constitute approval, authentication, or OS-level isolation.
 */
import fs from 'node:fs';
import path from 'node:path';
import { validateTask } from './factory-contracts-validator.js';
import {
    readJson, writeJsonAtomic, treeManifest, safePath
} from './filesystem-and-integrity.js';

/**
 * Loads the task and profile, validates their service contracts, and
 * checks that the declared Node.js evaluator resolves to an existing
 * file within the control directory.
 *
 * Used by the planned CLI validation and the seal/verify operations
 * to obtain a usable bundle. Does not execute the evaluator or seal
 * the policy, and does not require a candidate implementation.
 *
 * @param {string} directory Control bundle directory.
 * @returns {{control: string, task: object, profile: object}} Validated bundle.
 * @throws {Error} If loading, validation, or evaluator resolution fails.
 */
export function loadControl(directory) {
    const control = path.resolve(directory);
    const task = readJson(safePath(control, 'task.json'));
    const profile = readJson(safePath(control, 'profile.json'));

    validateTask(task, profile);

    for (const check of task.checks) {
        const [command, script] = check.argv;
        if (command !== 'node' || !script?.startsWith('{control}/'))
            throw new Error(`Unsupported evaluator: ${check.id}`);

        const evaluator = safePath(control, script.slice('{control}/'.length));
        if (!fs.statSync(evaluator).isFile())
            throw new Error(`Invalid evaluator: ${check.id}`);
    }

    return { control, task, profile };
}

/**
 * Records the current control bundle's file manifest and content digest
 * in seal.json, excluding the seal itself from the hashed input.
 *
 * Intended for explicit operator use before a delivery run, after
 * independent review of the policy. Returns the digest so the operator
 * can retain it separately as the expected policy identity.
 *
 * Refuses an existing seal in normal sequential use. A seal records
 * content identity; it does not establish who approved the policy.
 *
 * @param {string} directory Control bundle directory.
 * @returns {{policyDigest: string, files: number}} Digest and file count.
 * @throws {Error} If validation, sealing, or writing the manifest fails.
 */
export function sealControl(directory) {
    const { control } = loadControl(directory);
    const sealPath = safePath(control, 'seal.json');

    if (fs.existsSync(sealPath))
        throw new Error('Control is already sealed');

    const manifest = treeManifest(control, { exclude: ['seal.json'] });
    writeJsonAtomic(sealPath, { schemaVersion: 1, ...manifest });

    return {
        policyDigest: manifest.digest,
        files: Object.keys(manifest.files).length
    };
}

/**
 * Checks that the current control bundle and its recorded seal agree
 * with an independently supplied expected policy digest.
 *
 * Intended for the delivery controller before execution and after
 * relevant builder/evaluator activity, to detect changes to acceptance
 * criteria. A mismatch must not be resolved by silently resealing.
 *
 * Successful verification establishes content consistency at the
 * time of the check, not product acceptance or release authorization.
 *
 * @param {string} directory Control bundle directory.
 * @param {string} expectedDigest Independently selected SHA-256 digest.
 * @returns {{control: string, task: object, profile: object, policyDigest: string}} Verified bundle.
 * @throws {Error} If the digest is invalid, inputs are unreadable,
 * or the recorded and actual identities do not match.
 */
export function verifyControl(directory, expectedDigest) {
    if (!/^[a-f0-9]{64}$/.test(expectedDigest ?? ''))
        throw new Error('Valid policy digest required');

    const loaded = loadControl(directory);
    const seal = readJson(safePath(loaded.control, 'seal.json'));
    const actual = treeManifest(loaded.control, { exclude: ['seal.json'] });

    if (seal?.schemaVersion !== 1 ||
        seal.digest !== expectedDigest ||
        actual.digest !== expectedDigest ||
        JSON.stringify(actual.files) !== JSON.stringify(seal.files))
        throw new Error('Control integrity mismatch');

    return { ...loaded, policyDigest: actual.digest };
}
