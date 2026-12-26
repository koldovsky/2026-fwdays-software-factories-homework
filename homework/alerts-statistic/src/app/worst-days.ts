import { Alert } from './alerts';
import { CompleteDays, DayPart, partsByDay } from './days';

/** The three complete days with the most alert time, highest first; of equal ones the later. */
export function worstDays(alerts: readonly Alert[], days: CompleteDays): DayPart[] {
  const totals = new Map<string, number>();
  for (const { start, end } of alerts) {
    if (!end) continue;
    // Split first: an alert that began or ends outside the complete days still gives its part.
    for (const { day, ms } of partsByDay(start, end)) {
      if (day >= days.first && day <= days.last) totals.set(day, (totals.get(day) ?? 0) + ms);
    }
  }
  return [...totals]
    .map(([day, ms]) => ({ day, ms }))
    .filter(({ ms }) => ms > 0)
    .sort((a, b) => b.ms - a.ms || b.day.localeCompare(a.day))
    .slice(0, 3);
}
