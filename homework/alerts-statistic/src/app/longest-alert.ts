import { Component, computed, inject } from '@angular/core';
import { AlertHistory } from './alert-history';
import { formatDay, formatDuration } from './format';
import { longestAlerts } from './longest-alerts';
import { Ranked, Ranking } from './ranking';

@Component({
  imports: [Ranking],
  selector: 'app-longest-alert',
  template: `<app-ranking labelHeading="Date" valueHeading="Longest alert" [rows]="rows()" />`,
})
export class LongestAlert {
  private readonly history = inject(AlertHistory);
  protected readonly rows = computed<readonly Ranked[]>(() => {
    const days = this.history.days();
    if (!days) return [];
    return longestAlerts(this.history.alerts(), days).map(({ day, ms }) => ({
      label: formatDay(day),
      value: formatDuration(ms),
    }));
  });
}
