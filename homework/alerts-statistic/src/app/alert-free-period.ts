import { Component, computed, inject } from '@angular/core';
import { alertFreePeriods } from './alert-free-periods';
import { AlertHistory } from './alert-history';
import { formatLength, formatTime } from './format';
import { Ranked, Ranking } from './ranking';

@Component({
  imports: [Ranking],
  selector: 'app-alert-free-period',
  template: `<app-ranking [headings]="['Start', 'End', 'Length']" [rows]="rows()" />`,
})
export class AlertFreePeriod {
  private readonly history = inject(AlertHistory);
  protected readonly rows = computed<readonly Ranked[]>(() =>
    alertFreePeriods(this.history.alerts()).map(({ start, end, ms }) => [
      formatTime(start.kyiv),
      formatTime(end.kyiv),
      formatLength(ms),
    ]),
  );
}
