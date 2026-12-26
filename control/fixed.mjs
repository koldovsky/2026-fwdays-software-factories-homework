const slot = ({ phone, date, time }) => JSON.stringify([phone.replace(/[\s-]/g, ''), date, time]);

export function book(store, request) {
  const existing = store.find(booking => slot(booking) === slot(request));
  if (existing) return existing.id;
  const booking = { id: String(store.length + 1), ...request };
  store.push(booking);
  return booking.id;
}
