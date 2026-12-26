export function projectDeposit({ initialAmount, rate, ratePeriod, monthlyContribution }) {
  const monthlyRate = rate / 100;
  const years = [];
  let balance = initialAmount;

  for (let month = 1; month <= 120; month += 1) {
    balance = (balance + monthlyContribution) * (1 + monthlyRate);

    if (month % 12 === 0) {
      const contributions = initialAmount + monthlyContribution * month;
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
