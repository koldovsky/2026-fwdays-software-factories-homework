export function book(store, request) {
  const booking = { id: String(store.length + 1), ...request };
  store.push(booking);
  return booking.id;
}
