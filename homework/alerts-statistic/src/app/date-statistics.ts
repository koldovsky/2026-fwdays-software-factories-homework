import { Component, computed, inject, signal } from '@angular/core';
import { AlertHistory } from './alert-history';
import { alertsOfDay } from './alerts-of-day';
import { AnswerTable, Row } from './answer-table';
import { DayPicker } from './day-picker';
import { formatCauses, formatClock, formatDay, formatDuration, formatTime } from './format';
import { Moment } from './kyiv-time';

interface Figure {
  label: string;
  value: string;
}

/** What the tab shows of the picked date. Without alerts it has no figures and no rows. */
interface Statistics {
  date: string;
  figures: readonly Figure[];
  rows: readonly Row[];
}

// A time on the picked date needs no date.
const timeOn = (day: string, { kyiv }: Moment): string =>
  kyiv.startsWith(day) ? formatClock(kyiv) : formatTime(kyiv);

@Component({
  imports: [AnswerTable, DayPicker],
  selector: 'app-date-statistics',
  styles: `
    dl {
      display: grid;
      grid-template-columns: max-content max-content;
      gap: 0.25rem 1.5rem;
    }
    dd {
      margin: 0;
      font-weight: 500;
    }
  `,
  template: `
    @if (days(); as days) {
      <app-day-picker [days]="days" (picked)="picked.set($event)" />
    }
    @if (result(); as result) {
      <h2>{{ result.date }}</h2>
      @if (result.rows.length) {
        <dl>
          @for (figure of result.figures; track figure.label) {
            <dt>{{ figure.label }}</dt>
            <dd>{{ figure.value }}</dd>
          }
        </dl>
        <app-answer-table
          [headings]="['Start', 'End', 'Duration', 'Causes']"
          [rows]="result.rows"
        />
      } @else {
        <p>No alerts on this date.</p>
      }
    }
  `,
})
export class DateStatistics {
  private readonly history = inject(AlertHistory);
  protected readonly days = this.history.days;
  protected readonly picked = signal<string | null>(null);
  protected readonly result = computed<Statistics | null>(() => {
    const day = this.picked();
    if (!day) return null;
    const { alerts, started, sum, longest, alertTime } = alertsOfDay(this.history.alerts(), day);
    const ofStarted = (ms: number) => (started ? formatDuration(ms) : '–');
    const figures: Figure[] = [
      { label: 'Alerts started', value: `${started}` },
      { label: 'Total alert time', value: formatDuration(alertTime) },
      { label: 'Average alert duration', value: ofStarted(sum / started) },
      { label: 'Longest alert', value: ofStarted(longest) },
    ];
    const rows: Row[] = alerts.map((alert) => [
      timeOn(day, alert.start),
      timeOn(day, alert.end!),
      formatDuration(alert.durationMs!),
      formatCauses(alert.causes),
    ]);
    return { date: formatDay(day), figures, rows };
  });
}
