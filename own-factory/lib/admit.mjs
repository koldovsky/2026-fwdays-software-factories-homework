// Admission: what must be true before the first maker call.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { digestOf, fileEntry, manifest } from './digest.mjs';

// The requirement is two files. One digest covers both, byte for byte.
export const REQUIREMENT_FILES = ['target/task.md', 'task-card.md'];
export const requirementDigest = root => digestOf(REQUIREMENT_FILES.map(path => fileEntry(path, readFileSync(join(root, path)))));

export const isFullDigest = value => /^[0-9a-f]{64}$/.test(value ?? '');

// `maker` is who will do the work: nobody approves a requirement for themselves.
export const approvalValid = (approval, requirement, maker) =>
  isFullDigest(approval?.requirement) && approval.requirement === requirement && !!approval.by && approval.by !== maker;

// The rules are everything that judges the maker: the factory code, the oracle, the policy, the CI files and the dependency lists.
const RULE_FOLDERS = ['own-factory/lib', 'own-factory/guards', 'own-factory/control', '.github'];
const RULE_FILES = ['own-factory/factory.mjs', 'own-factory/policy.json', 'package.json', 'package-lock.json'];
export const rulesDigest = repo => digestOf([
  ...RULE_FOLDERS.filter(folder => existsSync(join(repo, folder)))
    .flatMap(folder => manifest(join(repo, folder)).map(file => ({ ...file, path: `${folder}/${file.path}` }))),
  ...RULE_FILES.filter(path => existsSync(join(repo, path))).map(path => fileEntry(path, readFileSync(join(repo, path)))),
  // The approvals are not a rule: an approval would change what it approves.
].filter(file => file.path !== 'own-factory/control/approvals.json'));
export const rulesApproved = (approval, rules, owner) => isFullDigest(approval?.rules) && approval.rules === rules && approval.by === owner;

export const requirementIds = task => [...task.matchAll(/^- (R\d+)\. /gm)].map(([, id]) => id);
// Every requirement needs a visible case and a case from the saved or the private set.
export const uncovered = (ids, { public: visible, regression = [], holdout = [] }) => {
  const has = (cases, id) => cases.some(item => item.req === id);
  return ids.filter(id => !has(visible, id) || !has([...regression, ...holdout], id));
};

const CLASSES = [['docs', /^[\w-]+\.md$/], ['logic', /^[\w-]+\.mjs$/]];
// The class of a change. A mixed change takes the strictest class; what is not known is forbidden.
export function classify(paths, protectedPaths) {
  const found = paths.map(path => protectedPaths.includes(path) ? 'forbidden' : CLASSES.find(([, pattern]) => pattern.test(path))?.[0] ?? 'forbidden');
  return ['forbidden', 'logic', 'docs'].find(name => found.includes(name)) ?? 'forbidden';
}
