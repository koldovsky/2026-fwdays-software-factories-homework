const round = value => Math.round((value + Number.EPSILON) * 100) / 100;
const empty = () => ({ quantity: 0, proceeds: 0, cost: 0, result: 0 });
// SEK amounts are rounded, USDT quantities are not.
const rounded = group => Object.fromEntries(Object.entries(group)
  .map(([key, value]) => [key, key === 'quantity' ? value : round(value)]));
const positive = value => Number.isFinite(value) && value > 0;

export function calculate(trades) {
  let quantity = 0;
  let cost = 0;
  const prices = [];
  const gains = empty();
  const losses = empty();

  for (const trade of trades) {
    if (trade.type !== 'buy' && trade.type !== 'sell') throw new Error('unknown trade type');
    if (!positive(trade.quantity) || !positive(trade.price)) throw new Error('quantity and price must be positive numbers');
    if (trade.type === 'buy') {
      prices.push(trade.price);
      quantity += trade.quantity;
      cost += trade.quantity * trade.price;
      continue;
    }
    if (trade.quantity > quantity) throw new Error('sale is larger than the holding');

    const taken = (prices.reduce((sum, price) => sum + price, 0) / prices.length) * trade.quantity;
    const proceeds = trade.quantity * trade.price;
    quantity -= trade.quantity;
    cost -= taken;

    const result = proceeds - taken;
    if (round(result) === 0) continue;
    const group = result > 0 ? gains : losses;
    group.quantity += trade.quantity;
    group.proceeds += proceeds;
    group.cost += taken;
    group.result += Math.abs(result);
  }

  return { gains: rounded(gains), losses: rounded(losses), held: rounded({ quantity, cost }) };
}
