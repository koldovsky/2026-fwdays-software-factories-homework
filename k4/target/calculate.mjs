// Exact fractions [numerator, denominator] with BigInt, so that no rounding
// happens before the output. The denominator is always positive.
function fraction(n, d = 1n) {
  let a = n < 0n ? -n : n;
  let b = d;
  while (b !== 0n) [a, b] = [b, a % b];
  return [n / a, d / a];
}

// Reads a number as the decimal it prints as, e.g. 0.1 becomes exactly 1/10.
function exact(number) {
  const [mantissa, exponent = '0'] = String(number).split('e');
  const [whole, decimals = ''] = mantissa.split('.');
  const digits = BigInt(whole + decimals);
  const shift = Number(exponent) - decimals.length;
  return shift >= 0
    ? fraction(digits * 10n ** BigInt(shift))
    : fraction(digits, 10n ** BigInt(-shift));
}

const add = ([a, b], [c, d]) => fraction(a * d + c * b, b * d);
const subtract = ([a, b], [c, d]) => fraction(a * d - c * b, b * d);
const multiply = ([a, b], [c, d]) => fraction(a * c, b * d);
const divide = ([a, b], [c, d]) => fraction(a * d, b * c); // c must be positive

// The nearest number to an exact decimal. Every quantity is a sum or difference of
// decimals, so some power of ten is always divisible by the denominator.
function toNumber([n, d]) {
  let places = 0n;
  while (10n ** places % d !== 0n) places += 1n;
  return Number(`${n * (10n ** places / d)}e-${places}`);
}
// Half up to 2 decimals. Only used for values that are never negative.
const toSek = ([n, d]) => Number((200n * n + d) / (2n * d)) / 100;

export function calculate(trades) {
  const zero = fraction(0n);
  const emptyGroup = () => ({ quantity: zero, proceeds: zero, cost: zero, result: zero });
  const gains = emptyGroup();
  const losses = emptyGroup();
  let held = { quantity: zero, cost: zero };

  for (const trade of trades) {
    if (trade.type !== 'buy' && trade.type !== 'sell') {
      throw new Error(`Unknown trade type: ${String(trade.type)}`);
    }
    for (const field of ['quantity', 'price']) {
      // Number.isFinite is also false for anything that is not a number, e.g. '5'.
      if (!Number.isFinite(trade[field]) || trade[field] <= 0) {
        throw new Error(`Invalid ${field}: ${String(trade[field])}`);
      }
    }

    const quantity = exact(trade.quantity);
    const amount = multiply(quantity, exact(trade.price));

    if (trade.type === 'buy') {
      held = { quantity: add(held.quantity, quantity), cost: add(held.cost, amount) };
      continue;
    }

    if (subtract(held.quantity, quantity)[0] < 0n) {
      throw new Error(`Cannot sell ${trade.quantity}: only ${toNumber(held.quantity)} held`);
    }
    const cost = multiply(held.cost, divide(quantity, held.quantity));
    held = { quantity: subtract(held.quantity, quantity), cost: subtract(held.cost, cost) };

    const difference = subtract(amount, cost);
    if (difference[0] === 0n) continue;

    const group = difference[0] > 0n ? gains : losses;
    const result = difference[0] > 0n ? difference : subtract(cost, amount);
    group.quantity = add(group.quantity, quantity);
    group.proceeds = add(group.proceeds, amount);
    group.cost = add(group.cost, cost);
    group.result = add(group.result, result);
  }

  const output = (group) => ({
    quantity: toNumber(group.quantity),
    proceeds: toSek(group.proceeds),
    cost: toSek(group.cost),
    result: toSek(group.result),
  });

  return {
    gains: output(gains),
    losses: output(losses),
    held: { quantity: toNumber(held.quantity), cost: toSek(held.cost) },
  };
}
