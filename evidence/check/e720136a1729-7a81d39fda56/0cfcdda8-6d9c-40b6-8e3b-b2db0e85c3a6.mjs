import { randomUUID } from 'node:crypto';

// Той самий номер може прийти з різними роздільниками: "+380 50 111-22-33".
const normalizePhone = (phone) => String(phone).replace(/[\s().-]/g, '');

export function book(store, request) {
  const phone = normalizePhone(request.phone);
  const existing = store.find(
    (b) =>
      normalizePhone(b.phone) === phone &&
      b.date === request.date &&
      b.time === request.time,
  );
  if (existing) return existing.id;

  const booking = { ...request, id: randomUUID() };
  store.push(booking);
  return booking.id;
}
