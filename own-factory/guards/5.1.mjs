import { join } from 'node:path';

const withTool = (role, tool) => async copy => {
  copy.policy(policy => { policy[role].tools.push(tool); });
  await copy.ready();
  return copy.factory('run');
};
const refused = { exit: 1, codes: ['BLOCKED ROLE_CAN_LEAK'], makerCalls: 0, reviewerCalls: 0 };

export default {
  title: 'no role has private data, untrusted input and a way out together',
  kind: 'refusal',
  limit: 'The policy states which role has private data and untrusted input. The tools in it are the ones that the session really gets. The connection to the model provider itself stays open.',
  cases: [
    { name: 'both sessions start with exactly the tools of the policy', run: async copy => {
      await copy.ready();
      const result = await copy.factory('run');
      const tools = role => { const [{ args }] = copy.calls(role); return args[args.indexOf('--tools') + 1]; };
      return { ...result, maker: tools('maker'), reviewer: tools('reviewer') };
    }, expected: { exit: 0, codes: ['ACCEPTED ALL_GATES_FULL'], makerCalls: 1, reviewerCalls: 1, maker: 'Read,Edit,Write,Glob,Grep', reviewer: '' } },
    { name: 'the maker gets a web tool', run: withTool('maker', 'WebFetch'), expected: refused },
    { name: 'the reviewer gets a shell in the command `review`', run: async copy => {
      copy.policy(policy => { policy.reviewer.tools.push('Bash'); });
      return copy.factory('review', join(copy.own, 'control', 'defect'));
    }, expected: refused },
    { name: 'the reviewer gets a shell', run: withTool('reviewer', 'Bash'), expected: refused },
  ],
};
