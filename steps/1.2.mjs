const isNumber = value => Number.isFinite(value) && value >= 0;

export const good = {
  tests: [
    {
      requirementId: 'CALC-01',
      name: 'поповнення під місячні 1% за рік',
      input: {
        initialAmount: 0,
        rate: 1,
        ratePeriod: 'monthly',
        monthlyContribution: 100,
        months: 12,
      },
      expected: {
        year: 1,
        contributions: 1200,
        interest: 80.93,
        balance: 1280.93,
      },
    },
  ],
};

export const bad = { tests: [] };

export function check(job, data) {
  const all = Array.isArray(data?.tests) ? data.tests : [];
  const linked = all.filter(test => test?.requirementId === job?.id);
  const valid = linked.filter(test => {
    const input = test?.input;
    const expected = test?.expected;
    return typeof test?.name === 'string' && test.name.trim().length > 0 &&
      isNumber(input?.initialAmount) &&
      isNumber(input?.rate) &&
      ['annual', 'monthly'].includes(input?.ratePeriod) &&
      isNumber(input?.monthlyContribution) &&
      Number.isSafeInteger(input?.months) && input.months > 0 && input.months % 12 === 0 &&
      Number.isSafeInteger(expected?.year) && expected.year === input.months / 12 &&
      isNumber(expected?.contributions) &&
      isNumber(expected?.interest) &&
      isNumber(expected?.balance);
  });

  const ok = linked.length > 0 && linked.length === valid.length;
  return {
    ok,
    reason: `${job?.id ?? 'без ID'} — точних тестів для вимоги ${valid.length}/${linked.length}, потрібно щонайменше 1`,
  };
}
