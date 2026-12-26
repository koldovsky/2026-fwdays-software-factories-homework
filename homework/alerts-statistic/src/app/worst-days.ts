import { Alert } from './alerts';
import { alertTimeByDay, CompleteDays, DayPart, topThreeDays } from './days';

/** The three complete days with the most alert time, highest first; of equal ones the later. */
export function worstDays(alerts: readonly Alert[], days: CompleteDays): DayPart[] {
  return topThreeDays(alertTimeByDay(alerts, days));
}
