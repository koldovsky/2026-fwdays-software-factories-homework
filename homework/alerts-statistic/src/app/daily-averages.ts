import { Alert } from './alerts';
import {
  alertTimeByDay,
  CompleteDays,
  completeDaysOfYear,
  CompleteYear,
  completeYears,
} from './days';

/** A year with the alert time on its complete days, in milliseconds, and their number. */
export interface YearDays extends CompleteYear {
  sum: number;
  days: number;
}

export interface DailyAverages {
  /** The alert time of each complete day that has some. */
  byDay: ReadonlyMap<string, number>;
  /** Each year that has a complete day, oldest first. */
  years: YearDays[];
}

export function dailyAverages(alerts: readonly Alert[], days: CompleteDays): DailyAverages {
  const byDay = alertTimeByDay(alerts, days);
  const sums = new Map<string, number>();
  for (const [day, ms] of byDay) {
    const year = day.slice(0, 4);
    sums.set(year, (sums.get(year) ?? 0) + ms);
  }
  const years = completeYears(days).map((found) => ({
    ...found,
    sum: sums.get(found.year) ?? 0,
    days: completeDaysOfYear(found.year, days),
  }));
  return { byDay, years };
}
