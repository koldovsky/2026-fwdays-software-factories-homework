/** A time of `created_at`: the instant in milliseconds, and the Kyiv date and time as given. */
export interface Moment {
  instant: number;
  kyiv: string;
}

const DAY = 24 * 60 * 60 * 1000;

// One formatter for all records: the history has thousands of them.
const KYIV = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Kyiv',
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

// Dates and times below are written as if they were UTC, so that they can be compared and
// subtracted without the time zone of the computer.

// The Kyiv date and time at this instant.
function kyivTime(instant: number): number {
  const parts = Object.fromEntries(
    KYIV.formatToParts(instant).map((part) => [part.type, Number(part.value)]),
  );
  return Date.UTC(
    parts['year'],
    parts['month'] - 1,
    parts['day'],
    parts['hour'],
    parts['minute'],
    parts['second'],
  );
}

// The day in Kyiv at this instant, as `YYYY-MM-DD`.
export function kyivDayOf(instant: number): string {
  return new Date(kyivTime(instant)).toISOString().slice(0, 10);
}

// The instant of this Kyiv date and time. In the hour that comes twice it is the first one.
// Throws for a time that the clocks skip: it does not exist.
function instantOf(time: number): number {
  // The clocks change months apart, so a day before and after are on the two sides of a change.
  const before = time - (kyivTime(time - DAY) - (time - DAY));
  if (kyivTime(before) === time) return before;
  const after = time - (kyivTime(time + DAY) - (time + DAY));
  if (kyivTime(after) === time) return after;
  throw new Error('The clocks in Kyiv skip this time.');
}

// Throws unless the text is a date and time in the form "YYYY-MM-DD HH:mm:ss" that exists
// in Kyiv.
export function toMoment(createdAt: string): Moment {
  const [year, month, day, hour, minute, second] = createdAt.split(/[- :]/).map(Number);
  const time = Date.UTC(year, month - 1, day, hour, minute, second);
  // Only such a text comes back exactly as it was written.
  if (
    Number.isNaN(time) ||
    new Date(time).toISOString().slice(0, 19).replace('T', ' ') !== createdAt
  ) {
    throw new Error(`Not a date and time: "${createdAt}"`);
  }
  return { instant: instantOf(time), kyiv: createdAt };
}
