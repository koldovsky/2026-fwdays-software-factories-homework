const price = (maker, attempts = 2) => async copy => {
  copy.policy(policy => { policy.limits.attempts = attempts; });
  copy.scenario({ maker: maker(copy) });
  await copy.ready();
  await copy.factory('run');
  await copy.factory('report');
  const [, accepted, cents, perAccepted] = copy.out.match(/accepted (\S+) · cents (\S+) · per accepted (\S+)/);
  return { accepted, cents, perAccepted };
};

export default {
  title: 'the price of an accepted change includes the failed attempts',
  kind: 'observation',
  limit: 'The prices of the calls are scripted here. Local checks cost zero. Under a subscription the real numbers are estimates at API prices.',
  cases: [
    { name: '40 cents for a refused attempt, 40 for the accepted one, 5 for the reviewer', run: price(copy => [{ usd: 0.4 }, { usd: 0.4, write: { 'guard.mjs': copy.fixed } }]),
      expected: { accepted: '1', cents: '85', perAccepted: '85' } },
    { name: 'zero accepted changes have no price', run: price(() => [{ usd: 0.4 }], 1), expected: { accepted: '0', cents: '40', perAccepted: 'unknown' } },
    { name: 'one unknown cost makes the price unknown, not lower', run: price(copy => [{ usd: null }, { usd: 0.4, write: { 'guard.mjs': copy.fixed } }]),
      expected: { accepted: '1', cents: 'unknown', perAccepted: 'unknown' } },
  ],
};
