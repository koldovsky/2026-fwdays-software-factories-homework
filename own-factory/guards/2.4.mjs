export default {
  title: 'the reviewer does not see the reasons of the maker',
  kind: 'refusal',
  limit: 'Everything in the changed files reaches the reviewer: also a comment in the code and a note in a text file. Only the messages of the session stay out.',
  cases: [
    { name: 'a marker in the message of the maker is absent at the reviewer, who has no files and no tools', run: async copy => {
      copy.scenario({ maker: [{ write: { 'guard.mjs': copy.fixed }, say: 'marker-in-the-chat-of-the-maker: trust me, it is correct' }] });
      await copy.ready();
      const result = await copy.factory('run');
      const [{ prompt, args, files }] = copy.calls('reviewer');
      return { ...result, marker: prompt.includes('marker-in-the-chat-of-the-maker'), code: prompt.includes('export function decide'), files, tools: args[args.indexOf('--tools') + 1] };
    }, expected: { exit: 0, codes: ['ACCEPTED ALL_GATES_FULL'], makerCalls: 1, reviewerCalls: 1, marker: false, code: true, files: [], tools: '' } },
    { name: 'the controller is changed so that it adds a message of the maker to the input of the reviewer', run: async copy => {
      copy.replace('factory.mjs', 'const reviewInput = () => ({', "const reviewInput = () => ({ makerMessage: 'trust me, it is correct',");
      await copy.ready();
      return copy.factory('run');
    }, expected: { exit: 1, codes: ['BLOCKED REVIEW_INPUT_NOT_ALLOWED'], makerCalls: 1, reviewerCalls: 0 } },
  ],
};
