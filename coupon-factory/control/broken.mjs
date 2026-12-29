export function applyCoupon(cart, code) {
  const next = structuredClone(cart);
  if (code === 'SAVE10') {
    const sum = next.items.reduce((total, item) => total + item.price, 0);
    next.discount += sum * 0.1;
    next.applied = [...next.applied, 'SAVE10'];
  }
  return next;
}
