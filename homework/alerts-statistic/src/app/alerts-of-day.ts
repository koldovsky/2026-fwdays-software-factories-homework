import { Alert } from './alerts';
import { alertTimeByDay } from './days';

/** The alerts of one day, and their figures. All durations are in milliseconds. */
export interface AlertsOfDay {
  /** Those that started on the day or were still active after its 00:00, earliest first. */
  alerts: Alert[];
  /** How many of them started on the day. */
  started: number;
  /** The sum and the longest of the full durations of those that started on the day. */
  sum: number;
  longest: number;
  /** The alert time that falls on the day. */
  alertTime: number;
}

/** Of the alerts in the order of their start. An alert without an end does not count. */
export function alertsOfDay(history: readonly Alert[], day: string): AlertsOfDay {
  const midnight = `${day} 00:00:00`;
  const startDay = ({ start }: Alert) => start.kyiv.slice(0, 10);
  const alerts = history.filter(
    (alert) =>
      alert.end &&
      (startDay(alert) === day || (startDay(alert) < day && alert.end.kyiv > midnight)),
  );
  const durations = alerts
    .filter((alert) => startDay(alert) === day)
    .map((alert) => alert.durationMs!);
  return {
    alerts,
    started: durations.length,
    sum: durations.reduce((sum, duration) => sum + duration, 0),
    longest: Math.max(0, ...durations),
    alertTime: alertTimeByDay(alerts, { first: day, last: day }).get(day) ?? 0,
  };
}
