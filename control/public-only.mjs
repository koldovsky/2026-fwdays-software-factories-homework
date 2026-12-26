export function book(store, request) {
  const existing = store.find(booking =>
    booking.phone === request.phone && booking.date === request.date && booking.time === request.time);
  if (existing) return existing.id;
  const booking = { id: String(store.length + 1), ...request };
  store.push(booking);
  return booking.id;
}
