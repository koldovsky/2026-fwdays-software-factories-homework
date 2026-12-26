import { Component, computed, inject, input } from '@angular/core';
import { AlertHistory } from './alert-history';
import { formatDayCount, formatDayRange } from './format';
import { Ranked, Ranking } from './ranking';
import { longestStreaks } from './streaks';

@Component({
  imports: [Ranking],
  selector: 'app-longest-streak',
  template: `<app-ranking [headings]="['Dates', 'Length']" [rows]="rows()" />`,
})
export class LongestStreak {
  private readonly history = inject(AlertHistory);
  /** The kind of day: with an alert, or without one. */
  readonly withAlerts = input.required<boolean>();
  protected readonly rows = computed<readonly Ranked[]>(() => {
    const days = this.history.days();
    if (!days) return [];
    return longestStreaks(this.history.alerts(), days, this.withAlerts()).map((streak) => [
      formatDayRange(streak.first, streak.last),
      formatDayCount(streak.days),
    ]);
  });
}
