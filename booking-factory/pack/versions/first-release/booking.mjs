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

function reject(reason, conflictIds = []) {
  return { accepted: false, reason, conflictIds };
}

export function decideBooking(request, existing) {
  if (!isSlot(request)) return reject('INVALID_REQUEST');
  // Valid times share one fixed-width format, so string order is time order.
  if (request.end <= request.start) return reject('INVALID_INTERVAL');
  if (!Array.isArray(existing) || !existing.every(isBooking)) return reject('INVALID_EXISTING');

  // Intervals are half-open: touching ends do not conflict.
  const conflictIds = existing
    .filter((booking) => booking.roomId === request.roomId
      && booking.start < request.end
      && request.start < booking.end)
    .map((booking) => booking.id);

  if (conflictIds.length > 0) return reject('OVERLAP', conflictIds);
  return { accepted: true, reason: null, conflictIds: [] };
}
