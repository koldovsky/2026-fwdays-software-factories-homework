export function projectDeposit({ initialAmount, rate, ratePeriod, monthlyContribution }) {
  const monthlyRate = ratePeriod === 'annual' ? rate / 1200 : rate / 100;
  const years = [];
  let balance = initialAmount;
  let contributions = initialAmount;

  for (let month = 1; month <= 120; month += 1) {
    contributions += monthlyContribution;
    balance = (balance + monthlyContribution) * (1 + monthlyRate);

    if (month % 12 === 0) {
      years.push({
        year: month / 12,
        contributions,
        interest: balance - contributions,
        balance,
      });
    }
  }

  return years;
}
