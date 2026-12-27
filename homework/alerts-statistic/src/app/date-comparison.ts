import { Component, computed, inject, signal } from '@angular/core';
import { AlertHistory } from './alert-history';
import { AnswerTable, Row } from './answer-table';
import { DailyAverages, dailyAverages, YearDays } from './daily-averages';
import { DayPicker } from './day-picker';
import { formatChange, formatDay, formatDuration, formatYear } from './format';

/** What the tab shows of the picked date. */
interface Comparison {
  date: string;
  total: string;
  rows: readonly Row[];
}

// The difference of a day from the average of a year. One division at the end: the difference
// from a divided average can miss an exact half.
function differenceFrom(total: number, { sum, days }: YearDays): string {
  const difference = total * days - sum;
  // Without an average there is no percentage, also if there is no difference.
  if (!difference && !sum) return formatDuration(0);
  return formatChange(difference, days, sum);
}

@Component({
  imports: [AnswerTable, DayPicker],
  selector: 'app-date-comparison',
  template: `
    @if (days(); as days) {
      <app-day-picker [days]="days" (picked)="picked.set($event)" />
    }
    @if (result(); as result) {
      <h2>{{ result.date }}</h2>
      <p>Total alert time: {{ result.total }}</p>
      <app-answer-table
        [headings]="['Year', 'Average total alert time per day', 'Difference']"
        [rows]="result.rows"
      />
    }
  `,
})
export class DateComparison {
  private readonly history = inject(AlertHistory);
  protected readonly days = this.history.days;
  protected readonly picked = signal<string | null>(null);
  private readonly averages = computed<DailyAverages | null>(() => {
    const days = this.days();
    return days && dailyAverages(this.history.alerts(), days);
  });
  protected readonly result = computed<Comparison | null>(() => {
    const picked = this.picked();
    const averages = this.averages();
    if (!picked || !averages) return null;
    const total = averages.byDay.get(picked) ?? 0;
    const rows: Row[] = averages.years.map((year) => [
      formatYear(year.year, year.whole),
      formatDuration(year.sum / year.days),
      differenceFrom(total, year),
    ]);
    return { date: formatDay(picked), total: formatDuration(total), rows };
  });
}
