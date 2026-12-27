import { Alert } from './alerts';
import { addDays, alertTimeByDay, CompleteDays } from './days';

/** What is ranked: the share of the complete days with an alert, or their average alert time. */
export type WeekdayKind = 'probability' | 'average';

/**
 * A day of the week, 0 for Monday to 6 for Sunday. Its value is `sum / count`: `count` is the
 * number of its complete days, and `sum` the number of those with an alert, or their total alert
 * time in milliseconds.
 */
export interface WeekdayValue {
  weekday: number;
  sum: number;
  count: number;
}

// The day of the week of a date `YYYY-MM-DD`, read as UTC on both sides, so that the time zone
// of the computer does not matter. 0 is Monday.
const weekdayOf = (day: string) => (new Date(Date.parse(day)).getUTCDay() + 6) % 7;

/** For each day of the week its value, highest first; of equal ones from Monday to Sunday. */
export function weekdayValues(
  alerts: readonly Alert[],
  days: CompleteDays,
  kind: WeekdayKind,
): WeekdayValue[] {
  const totals = alertTimeByDay(alerts, days);
  const week = Array.from({ length: 7 }, () => ({ count: 0, sum: 0 }));
  for (let day = days.first; day <= days.last; day = addDays(day, 1)) {
    const found = week[weekdayOf(day)];
    found.count += 1;
    const ms = totals.get(day);
    // A day with an alert adds 1 for the probability, and its alert time for the average.
    if (ms !== undefined) found.sum += kind === 'probability' ? 1 : ms;
  }
  return (
    week
      .map(({ sum, count }, weekday) => ({ weekday, sum, count }))
      // A day of the week without a complete day has no value.
      .filter(({ count }) => count > 0)
      // The sort is stable: equal values stay from Monday to Sunday.
      .sort((a, b) => b.sum / b.count - a.sum / a.count)
  );
}
