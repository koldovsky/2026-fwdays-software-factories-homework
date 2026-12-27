import { Alert, AlertRecord } from './alerts';
import { kyivDayOf, Moment, toMoment } from './kyiv-time';

// A day is the date in Kyiv as a text `YYYY-MM-DD`. Such texts sort in the order of time.

/** The first and the last day that the history covers in full. None if first is after last. */
export interface CompleteDays {
  first: string;
  last: string;
}

const DAY = 24 * 60 * 60 * 1000;

// Counts dates, written as if they were UTC: a day in Kyiv can last 23 or 25 hours.
export function addDays(day: string, count: number): string {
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

/**
 * The three items with the highest sizes, highest first. Of equal ones, the later one: `time`
 * gives a day or a Kyiv time as a text that sorts in the order of time.
 */
export function topThree<T>(
  items: readonly T[],
  size: (item: T) => number,
  time: (item: T) => string,
): T[] {
  return [...items].sort((a, b) => size(b) - size(a) || time(b).localeCompare(time(a))).slice(0, 3);
}

/** The three days with the highest values, highest first; of equal ones the later. */
export function topThreeDays(days: ReadonlyMap<string, number>): DayPart[] {
  const parts = [...days].map(([day, ms]) => ({ day, ms }));
  return topThree(
    parts,
    ({ ms }) => ms,
    ({ day }) => day,
  );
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

/** The alert time of each complete day that has some. An alert without an end gives none. */
export function alertTimeByDay(
  alerts: readonly Alert[],
  days: CompleteDays,
): ReadonlyMap<string, number> {
  const totals = new Map<string, number>();
  for (const { start, end } of alerts) {
    if (!end) continue;
    // Split first: an alert that began or ends outside the complete days still gives its part.
    for (const { day, ms } of partsByDay(start, end)) {
      // An alert that ends at midnight gives nothing to the day that begins then.
      if (ms > 0 && day >= days.first && day <= days.last) {
        totals.set(day, (totals.get(day) ?? 0) + ms);
      }
    }
  }
  return totals;
}

/** A calendar year that has a complete day. It is whole if all its days are complete. */
export interface CompleteYear {
  year: string;
  whole: boolean;
}

/** The number of complete days of a year that has one. */
export function completeDaysOfYear(year: string, { first, last }: CompleteDays): number {
  const from = first > `${year}-01-01` ? first : `${year}-01-01`;
  const to = last < `${year}-12-31` ? last : `${year}-12-31`;
  return (Date.parse(to) - Date.parse(from)) / DAY + 1;
}

/** The calendar years that have a complete day, oldest first. */
export function completeYears({ first, last }: CompleteDays): CompleteYear[] {
  // Without a complete day, the first and the last day can still be in one year.
  if (first > last) return [];
  const from = Number(first.slice(0, 4));
  return Array.from({ length: Number(last.slice(0, 4)) - from + 1 }, (_, index) => {
    const year = `${from + index}`;
    return { year, whole: first <= `${year}-01-01` && last >= `${year}-12-31` };
  });
}
