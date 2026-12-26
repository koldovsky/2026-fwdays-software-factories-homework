import { Alert } from './alerts';
import { addDays, alertTimeByDay, CompleteDays, topThree } from './days';

/** An unbroken run of complete days of one kind. */
export interface Streak {
  first: string;
  last: string;
  days: number;
}

/**
 * The three longest streaks of days with an alert, or of days without one, longest first; of
 * equal ones the later.
 */
export function longestStreaks(
  alerts: readonly Alert[],
  complete: CompleteDays,
  withAlerts: boolean,
): Streak[] {
  const alertDays = alertTimeByDay(alerts, complete);
  const streaks: Streak[] = [];
  let current: Streak | null = null;
  for (let day = complete.first; day <= complete.last; day = addDays(day, 1)) {
    if (alertDays.has(day) !== withAlerts) {
      current = null;
    } else if (current) {
      current.last = day;
      current.days++;
    } else {
      current = { first: day, last: day, days: 1 };
      streaks.push(current);
    }
  }
  return topThree(
    streaks,
    ({ days }) => days,
    ({ first }) => first,
  );
}
