import { Component, computed, inject, input } from '@angular/core';
import { AlertHistory } from './alert-history';
import { formatDuration, formatPercentage, formatWeekday } from './format';
import { Ranked, Ranking } from './ranking';
import { WeekdayKind, weekdayValues } from './weekdays';

@Component({
  imports: [Ranking],
  selector: 'app-weekday-ranking',
  template: `<app-ranking [headings]="['Day of the week', heading()]" [rows]="rows()" />`,
})
export class WeekdayRanking {
  private readonly history = inject(AlertHistory);
  readonly kind = input.required<WeekdayKind>();
  protected readonly heading = computed<string>(() =>
    this.kind() === 'probability' ? 'Probability' : 'Average total alert time',
  );
  protected readonly rows = computed<readonly Ranked[]>(() => {
    const days = this.history.days();
    if (!days) return [];
    const kind = this.kind();
    return weekdayValues(this.history.alerts(), days, kind).map(({ weekday, sum, count }) => [
      formatWeekday(weekday),
      kind === 'probability' ? formatPercentage(sum, count) : formatDuration(sum / count),
    ]);
  });
}
