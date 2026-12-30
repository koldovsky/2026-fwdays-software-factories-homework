// Admission: what must be true before the first maker call.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { digestOf, fileEntry } from './digest.mjs';

// The requirement is two files. One digest covers both, byte for byte.
export const REQUIREMENT_FILES = ['target/task.md', 'task-card.md'];
export const requirementDigest = root => digestOf(REQUIREMENT_FILES.map(path => fileEntry(path, readFileSync(join(root, path)))));

// `maker` is who will do the work: nobody approves a requirement for themselves.
export const approvalValid = (approval, requirement, maker) =>
  /^[0-9a-f]{64}$/.test(approval?.requirement ?? '') && approval.requirement === requirement && !!approval.by && approval.by !== maker;
