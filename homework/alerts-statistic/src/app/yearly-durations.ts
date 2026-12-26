import { Alert } from './alerts';
import { CompleteDays, CompleteYear, completeYears } from './days';

/** A year with the sum of the durations of its alerts, in milliseconds, and their number. */
export interface YearDurations extends CompleteYear {
  sum: number;
  count: number;
}

/**
 * Each year that has a complete day, oldest first. Its alerts are those that started on one of
 * its complete days, by the date in Kyiv, and have ended.
 */
export function yearlyDurations(alerts: readonly Alert[], days: CompleteDays): YearDurations[] {
  const totals = new Map<string, { sum: number; count: number }>();
  for (const { start, durationMs } of alerts) {
    const day = start.kyiv.slice(0, 10);
    if (durationMs === null || day < days.first || day > days.last) continue;
    const year = day.slice(0, 4);
    const { sum, count } = totals.get(year) ?? { sum: 0, count: 0 };
    totals.set(year, { sum: sum + durationMs, count: count + 1 });
  }
  return completeYears(days).map((year) => ({
    ...year,
    ...(totals.get(year.year) ?? { sum: 0, count: 0 }),
  }));
}
