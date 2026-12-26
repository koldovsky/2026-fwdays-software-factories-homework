import { AlertRecord } from './alerts';
import { kyivDayOf, Moment, toMoment } from './kyiv-time';

// A day is the date in Kyiv as a text `YYYY-MM-DD`. Such texts sort in the order of time.

/** The first and the last day that the history covers in full. None if first is after last. */
export interface CompleteDays {
  first: string;
  last: string;
}

const DAY = 24 * 60 * 60 * 1000;

// Counts dates, written as if they were UTC: a day in Kyiv can last 23 or 25 hours.
function addDays(day: string, count: number): string {
  return new Date(Date.parse(day) + count * DAY).toISOString().slice(0, 10);
}

/** From the day after the earliest record to the day before the time of loading. */
export function completeDays(records: AlertRecord[], loadedAt: number): CompleteDays {
  const earliest = records.reduce(
    (found, { at }) => (at.kyiv < found ? at.kyiv : found),
    records[0].at.kyiv,
  );
  return {
    first: addDays(earliest.slice(0, 10), 1),
    last: addDays(kyivDayOf(loadedAt), -1),
  };
}

/** A time that belongs to one day. */
export interface DayPart {
  day: string;
  ms: number;
}

/** The three days with the highest values, highest first; of equal ones the later. */
export function topThreeDays(days: ReadonlyMap<string, number>): DayPart[] {
  return [...days]
    .map(([day, ms]) => ({ day, ms }))
    .sort((a, b) => b.ms - a.ms || b.day.localeCompare(a.day))
    .slice(0, 3);
}

/** An alert cut at each midnight in Kyiv. */
export function partsByDay(start: Moment, end: Moment): DayPart[] {
  const parts: DayPart[] = [];
  const lastDay = end.kyiv.slice(0, 10);
  let from = start.instant;
  // Most alerts end on the day they start: they need no midnight.
  for (let day = start.kyiv.slice(0, 10); day < lastDay; day = addDays(day, 1)) {
    const midnight = toMoment(`${addDays(day, 1)} 00:00:00`).instant;
    parts.push({ day, ms: midnight - from });
    from = midnight;
  }
  parts.push({ day: lastDay, ms: end.instant - from });
  return parts;
}
