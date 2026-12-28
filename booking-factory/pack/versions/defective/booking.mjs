const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;

// Milliseconds of a time written as YYYY-MM-DDTHH:MMZ, or null. Writing the parsed time back
// refuses dates and hours that do not exist, such as 30 February or 24:00.
function toTime(value) {
  if (typeof value !== 'string' || !TIME.test(value)) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time) || `${new Date(time).toISOString().slice(0, 16)}Z` !== value) return null;
  return time;
}

const isName = value => typeof value === 'string' && value.length > 0;

// The room and the interval of a well-formed record, or null.
function toBooking(record) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return null;
  const { roomId } = record;
  const start = toTime(record.start);
  const end = toTime(record.end);
  return isName(roomId) && start !== null && end !== null ? { id: record.id, roomId, start, end } : null;
}

// The free time the request asks for around itself, in milliseconds: 0 without the property,
// null when it is not a whole number of zero or more minutes.
function toGap(request) {
  if (!Object.hasOwn(request, 'gapMinutes')) return 0;
  const { gapMinutes } = request;
  return Number.isInteger(gapMinutes) && gapMinutes >= 0 ? gapMinutes * 60000 : null;
}

const isInside = (time, booking) => booking.start <= time && time < booking.end;

const answer = (accepted, reason, conflictIds = []) => ({ accepted, reason, conflictIds });

export function decideBooking(request, existing) {
  const wanted = toBooking(request);
  const gap = wanted === null ? null : toGap(request);
  if (gap === null) return answer(false, 'INVALID_REQUEST');
  if (wanted.end <= wanted.start) return answer(false, 'INVALID_INTERVAL');

  if (!Array.isArray(existing)) return answer(false, 'INVALID_EXISTING');
  const bookings = existing.map(toBooking);
  if (!bookings.every(other => other !== null && isName(other.id) && other.end > other.start)) {
    return answer(false, 'INVALID_EXISTING');
  }

  const conflictIds = bookings
    .filter(other => other.roomId === wanted.roomId &&
      (isInside(wanted.start - gap, other) || isInside(wanted.end + gap - 1, other)))
    .map(other => other.id);
  return conflictIds.length ? answer(false, 'OVERLAP', conflictIds) : answer(true, null);
}
