export function book(store, request) {
  const existing = store.find(
    (b) => b.phone === request.phone && b.date === request.date && b.time === request.time,
  );
  if (existing) {
    return existing.id;
  }
  const usedIds = new Set(store.map((b) => String(b.id)));
  let n = store.length + 1;
  while (usedIds.has(String(n))) {
    n++;
  }
  const booking = { ...request, id: String(n) };
  store.push(booking);
  return booking.id;
}
