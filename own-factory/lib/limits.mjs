// Money is counted in whole cents, so a sum never drifts.

export function toCents(usd) {
  if (!/^\d+(\.\d{1,2})?$/.test(usd)) throw new Error(`not an amount in USD with at most two decimals: ${usd}`);
  const [whole, fraction = ''] = usd.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

// Asked before every paid call. `reserve` is the most that the next call may cost.
export function decide({ spent, reserve, attempts, stop }, limits) {
  if (![spent, reserve].every(cents => Number.isInteger(cents) && cents >= 0)) return 'INVALID';
  if (stop) return 'STOP';
  if (attempts >= limits.attempts) return 'LIMIT_ATTEMPTS';
  if (spent + reserve > limits.runCents) return 'LIMIT_MONEY';
  return 'RUN';
}
