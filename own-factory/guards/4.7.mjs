const split = words => async copy => {
  copy.policy(policy => { policy.limits.attempts = 1; });
  copy.scenario({ maker: [{ write: { 'guard.mjs': "import { judge } from './words.mjs';\nexport const decide = command => judge(command);\nexport const NAME = 'GG-01';\n", 'words.mjs': words(copy) } }] });
  await copy.ready();
  const result = await copy.factory('run');
  return { ...result, failed: copy.runs()[0].gates.at(-1).failed };
};
const asJudge = copy => copy.fixed.replace('function judge(', 'function judgePart(').replace('parts.map(judge)', 'parts.map(judgePart)').replace('export function decide(', 'export function judge(');

export default {
  title: 'an import cycle is refused and its path is shown',
  kind: 'refusal',
  limit: 'One rule of maintainability, for static imports between the files of the product.',
  cases: [
    { name: 'two files without a cycle are accepted', run: split(asJudge), expected: { exit: 0, codes: ['ACCEPTED ALL_GATES_FULL'], makerCalls: 1, reviewerCalls: 1, failed: [] } },
    { name: 'the second file imports the first one back', run: split(copy => `import { NAME } from './guard.mjs';\n${asJudge(copy)}export const owner = () => NAME;\n`),
      expected: { exit: 1, codes: ['REJECTED GATE_STRUCTURE', 'NOT_EARNED LIMIT_ATTEMPTS'], makerCalls: 1, reviewerCalls: 0, failed: ['guard.mjs → words.mjs → guard.mjs'] } },
  ],
};
