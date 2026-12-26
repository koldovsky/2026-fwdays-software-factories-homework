import { Component, computed, inject } from '@angular/core';
import { AlertHistory } from './alert-history';
import { formatDay, formatDuration } from './format';
import { Ranked, Ranking } from './ranking';
import { worstDays } from './worst-days';

@Component({
  imports: [Ranking],
  selector: 'app-worst-day',
  template: `<app-ranking labelHeading="Date" valueHeading="Total alert time" [rows]="rows()" />`,
})
export class WorstDay {
  private readonly history = inject(AlertHistory);
  protected readonly rows = computed<readonly Ranked[]>(() => {
    const days = this.history.days();
    if (!days) return [];
    return worstDays(this.history.alerts(), days).map(({ day, ms }) => ({
      label: formatDay(day),
      value: formatDuration(ms),
    }));
  });
}
