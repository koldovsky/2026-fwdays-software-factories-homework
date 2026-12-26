export function book(store, request) {
  const existing = store.find(
    (b) => b.phone === request.phone && b.date === request.date && b.time === request.time,
  );
  if (existing) {
    return existing.id;
  }
  const booking = { ...request, id: String(store.length + 1) };
  store.push(booking);
  return booking.id;
}
