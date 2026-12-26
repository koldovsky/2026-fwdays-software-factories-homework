import { Alert } from './alerts';
import { CompleteDays, DayPart, topThreeDays } from './days';

/**
 * The three complete days with the longest single alert, longest first; of equal ones the later.
 * A day's alerts are those that started on it and have ended.
 */
export function longestAlerts(alerts: readonly Alert[], days: CompleteDays): DayPart[] {
  const longest = new Map<string, number>();
  for (const { start, durationMs } of alerts) {
    const day = start.kyiv.slice(0, 10);
    if (durationMs === null || day < days.first || day > days.last) continue;
    longest.set(day, Math.max(durationMs, longest.get(day) ?? 0));
  }
  return topThreeDays(longest);
}
