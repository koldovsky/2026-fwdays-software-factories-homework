import { Alert } from './alerts';
import { topThree } from './days';
import { Moment } from './kyiv-time';

/** The time from the end of an alert to the start of the next one. */
export interface AlertFreePeriod {
  start: Moment;
  end: Moment;
  ms: number;
}

/**
 * The three longest alert-free periods between the alerts, which are in the order of time: longest
 * first, of equal ones the later.
 */
export function alertFreePeriods(alerts: readonly Alert[]): AlertFreePeriod[] {
  const periods: AlertFreePeriod[] = [];
  let start: Moment | null = null;
  for (const alert of alerts) {
    if (start) periods.push({ start, end: alert.start, ms: alert.start.instant - start.instant });
    // Only the last alert can be without an end.
    start = alert.end;
  }
  return topThree(
    periods,
    ({ ms }) => ms,
    ({ start }) => start.kyiv,
  );
}
