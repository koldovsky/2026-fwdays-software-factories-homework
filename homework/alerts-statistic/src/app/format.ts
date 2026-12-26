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
  return `${formatDay(kyiv.slice(0, 10))}, ${kyiv.slice(11, 16)}`;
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
