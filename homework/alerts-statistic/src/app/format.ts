import { Cause } from './alerts';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "2 May 2024" from a day `YYYY-MM-DD`. */
export function formatDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return `${date} ${MONTHS[month - 1]} ${year}`;
}

// The names that a month can be typed with, in lower case: in full, or its first three letters,
// and "sept", which the calendar writes.
const MONTH_NAMES: ReadonlyMap<string, number> = new Map<string, number>([
  ...MONTHS.map((name, index): [string, number] => [name.toLowerCase(), index + 1]),
  ...MONTHS.map((name, index): [string, number] => [name.slice(0, 3).toLowerCase(), index + 1]),
  ['sept', 9],
]);

/** The parts of a typed date. A month name that is not known gives the month 0. */
interface TypedDate {
  year: string;
  month: number;
  date: string;
}

// "3 January 2024" or "3 Jan 2024", "2024-01-03", or "03.01.2024" as day.month.year.
function typedDate(text: string): TypedDate | null {
  const named = /^(\d{1,2}) ([a-z]+) ([1-9]\d{3})$/i.exec(text);
  if (named) {
    const month = MONTH_NAMES.get(named[2].toLowerCase()) ?? 0;
    return { year: named[3], month, date: named[1] };
  }
  const iso = /^([1-9]\d{3})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) return { year: iso[1], month: Number(iso[2]), date: iso[3] };
  const dotted = /^(\d{1,2})\.(\d{1,2})\.([1-9]\d{3})$/.exec(text);
  if (dotted) return { year: dotted[3], month: Number(dotted[2]), date: dotted[1] };
  return null;
}

/**
 * The day `YYYY-MM-DD` of a typed text, or null. The forms are those of `typedDate`. Upper or
 * lower case, a leading zero of the day and extra spaces do not matter. The date must exist, in a
 * year from 1000: JavaScript would read an earlier year such as 0024 as 1924.
 */
export function parseDay(text: string): string | null {
  const found = typedDate(text.trim().replace(/\s+/g, ' '));
  if (!found) return null;
  const { year, month, date } = found;
  // Day 0 of the next month is the last day of this one.
  const length = new Date(Date.UTC(Number(year), month, 0)).getUTCDate();
  if (month < 1 || month > 12 || Number(date) < 1 || Number(date) > length) return null;
  return `${year}-${String(month).padStart(2, '0')}-${date.padStart(2, '0')}`;
}

/** "4 h 30 min" or "45 min" from milliseconds, rounded to whole minutes, half up. */
export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

/** As `formatDuration`, but from 24 hours up as "4 d 4 h 30 min". One "d" is 24 hours. */
export function formatLength(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  if (!days) return formatDuration(ms);
  return `${days} d ${Math.floor(minutes / 60) % 24} h ${minutes % 60} min`;
}

/** "4 March 2024, 01:30" from a Kyiv time `YYYY-MM-DD HH:mm:ss`. The seconds are cut off. */
export function formatTime(kyiv: string): string {
  return `${formatDay(kyiv.slice(0, 10))}, ${formatClock(kyiv)}`;
}

/** "01:30" from a Kyiv time `YYYY-MM-DD HH:mm:ss`. The seconds are cut off. */
export function formatClock(kyiv: string): string {
  return kyiv.slice(11, 16);
}

// In the order in which they are written.
const CAUSE_TEXTS: Record<Cause, string> = {
  missile: 'missile',
  drone: 'drone',
  ballistic: 'ballistic',
  'massive-drone': 'massive drone',
  misaligned: 'misaligned',
};

/** "missile, drone" from causes in any order, each given once, or "not specified" for none. */
export function formatCauses(causes: readonly Cause[]): string {
  const texts = Object.entries(CAUSE_TEXTS)
    .filter(([cause]) => causes.includes(cause as Cause))
    .map(([, text]) => text);
  return texts.length ? texts.join(', ') : 'not specified';
}

/** "6 June 2024 – 9 June 2024" from the first and the last day, or one date if they are the same. */
export function formatDayRange(first: string, last: string): string {
  return first === last ? formatDay(first) : `${formatDay(first)} – ${formatDay(last)}`;
}

/** "4 days" or "1 day". */
export function formatDayCount(count: number): string {
  return count === 1 ? '1 day' : `${count} days`;
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** "Monday" for 0 to "Sunday" for 6. */
export function formatWeekday(weekday: number): string {
  return WEEKDAYS[weekday];
}

/** "33.3%" from a part and its whole, rounded to one decimal, half up. */
export function formatPercentage(part: number, whole: number): string {
  // Multiplied first: 201 / 400 * 1000 comes out below 502.5.
  return `${(Math.round((part * 1000) / whole) / 10).toFixed(1)}%`;
}

/** "2024", or "2024 (incomplete)" if not all days of the year are complete. */
export function formatYear(year: string, whole: boolean): string {
  return whole ? year : `${year} (incomplete)`;
}

/**
 * A change with its sign, such as "-50 min (-41.7%)": `part / count` milliseconds, and
 * `part / base` as the fraction. No change is "0 min (0.0%)". Any other change from a base of
 * 0 has no percentage. The size is rounded without the sign, so a change that rounds to 0 keeps
 * it.
 */
export function formatChange(part: number, count: number, base: number): string {
  // Also from a base of 0, which allows no division.
  if (!part) return '0 min (0.0%)';
  const sign = part > 0 ? '+' : '-';
  const size = Math.abs(part);
  const minutes = `${sign}${formatDuration(size / count)}`;
  return base ? `${minutes} (${sign}${formatPercentage(size, base)})` : minutes;
}
