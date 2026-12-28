const TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})Z$/;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isId(value) {
  return typeof value === 'string' && value.length > 0;
}

function daysInMonth(year, month) {
  if (month === 2) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function isTime(value) {
  if (typeof value !== 'string') return false;
  const match = TIME_PATTERN.exec(value);
  if (match === null) return false;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  return month >= 1 && month <= 12
    && day >= 1 && day <= daysInMonth(year, month)
    && hour <= 23 && minute <= 59;
}

function isSlot(value) {
  return isObject(value) && isId(value.roomId) && isTime(value.start) && isTime(value.end);
}

function isBooking(value) {
  return isSlot(value) && isId(value.id) && value.end > value.start;
}

// gapMinutes is optional, but when present it must be a whole number, zero or more.
function hasValidGap(request) {
  if (!Object.hasOwn(request, 'gapMinutes')) return true;
  return Number.isInteger(request.gapMinutes) && request.gapMinutes >= 0;
}

// Whole minutes since the epoch, for an already validated time.
function toMinutes(time) {
  return Date.parse(time) / 60000;
}

function reject(reason, conflictIds = []) {
  return { accepted: false, reason, conflictIds };
}

export function decideBooking(request, existing) {
  if (!isSlot(request) || !hasValidGap(request)) return reject('INVALID_REQUEST');
  // Valid times share one fixed-width format, so string order is time order.
  if (request.end <= request.start) return reject('INVALID_INTERVAL');
  if (!Array.isArray(existing) || !existing.every(isBooking)) return reject('INVALID_EXISTING');

  const gap = Object.hasOwn(request, 'gapMinutes') ? request.gapMinutes : 0;
  const start = toMinutes(request.start);
  const end = toMinutes(request.end);

  // A booking conflicts when fewer than `gap` free minutes separate it from the
  // request on both sides. With no gap this is a half-open interval overlap.
  const conflictIds = existing
    .filter((booking) => booking.roomId === request.roomId
      && toMinutes(booking.start) - end < gap
      && start - toMinutes(booking.end) < gap)
    .map((booking) => booking.id);

  if (conflictIds.length > 0) return reject('OVERLAP', conflictIds);
  return { accepted: true, reason: null, conflictIds: [] };
}
