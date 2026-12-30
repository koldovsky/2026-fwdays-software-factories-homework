// Admission: what must be true before the first maker call.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { digestOf, fileEntry, manifest } from './digest.mjs';
import { FILE_TOOLS } from './maker.mjs';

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

// Every ID that the text mentions, in any form: a list style that is not recognised must not hide a requirement.
// Nor does the Cyrillic letter that looks like R: no case has such an ID, so the admission stops.
export const requirementIds = task => [...new Set(task.match(/(?<![\p{L}\p{N}_])[R\u0420]\d+(?![\p{L}\p{N}_])/gu) ?? [])];
// Every requirement needs a visible case and a case from the saved or the private set.
export const uncovered = (ids, { public: visible, regression = [], holdout = [] }) => {
  const has = (cases, id) => cases.some(item => item.req === id);
  return ids.filter(id => !has(visible, id) || !has([...regression, ...holdout], id));
};

// The policy has to be complete and safe before anything starts. `guards` are the principles that have a control fault.
const NOT_A_RULE = ['task', 'owner', 'ruleOwners'];
export function policyProblem(policy, guards) {
  const orphans = Object.keys(policy).filter(name => !NOT_A_RULE.includes(name))
    .filter(name => !policy.ruleOwners[name]?.owner || !guards.includes(policy.ruleOwners[name].guard));
  if (orphans.length) return { reason: 'RULE_WITHOUT_OWNER', detail: orphans.join(', ') };
  // Only the five file tools are known to stay on this machine. Any other tool counts as a way out.
  const leaky = ['maker', 'reviewer'].filter(role => policy[role].privateData && policy[role].untrustedInput && policy[role].tools.some(tool => !FILE_TOOLS.includes(tool)));
  return leaky.length ? { reason: 'ROLE_CAN_LEAK', detail: leaky.join(', ') } : null;
}

// How much plan a task needs depends on the class of its change: each label has to be on the card with a text after it.
export const missingPlan = (card, labels) => labels.filter(label => !card.split('\n').some(line => {
  const at = line.indexOf(label);
  return at >= 0 && line.slice(at + label.length).replace(/[^\p{L}\p{N}]/gu, '').length > 0;
}));

const CLASSES = [['docs', /^[\w-]+\.md$/], ['logic', /^[\w-]+\.mjs$/]];
// The class of a change. A mixed change takes the strictest class; what is not known is forbidden.
export function classify(paths, protectedPaths) {
  const found = paths.map(path => protectedPaths.includes(path) ? 'forbidden' : CLASSES.find(([, pattern]) => pattern.test(path))?.[0] ?? 'forbidden');
  return ['forbidden', 'logic', 'docs'].find(name => found.includes(name)) ?? 'forbidden';
}
