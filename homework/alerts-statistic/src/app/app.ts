import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatListModule, MatSelectionListChange } from '@angular/material/list';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { AlertFreePeriod } from './alert-free-period';
import { AlertHistory } from './alert-history';
import { DateComparison } from './date-comparison';
import { DateStatistics } from './date-statistics';
import { LongestAlert } from './longest-alert';
import { LongestStreak } from './longest-streak';
import {
  ALERT_FREE_PERIOD,
  ALERT_FREE_STREAK,
  COMPARE_DATE,
  DATE_STATISTICS,
  LONGEST_ALERT,
  QUESTIONS,
  STREAK_WITH_ALERTS,
  WEEKDAY_AVERAGE,
  WEEKDAY_PROBABILITY,
  WORST_DAY,
  YEARLY_DURATION,
} from './questions';
import { WeekdayRanking } from './weekday-ranking';
import { WorstDay } from './worst-day';
import { YearlyDuration } from './yearly-duration';

@Component({
  imports: [
    MatButtonModule,
    MatListModule,
    MatProgressSpinnerModule,
    WorstDay,
    LongestAlert,
    LongestStreak,
    AlertFreePeriod,
    WeekdayRanking,
    YearlyDuration,
    DateComparison,
    DateStatistics,
  ],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  protected readonly history = inject(AlertHistory);
  protected readonly questions = QUESTIONS;
  protected readonly worstDay = WORST_DAY;
  protected readonly longestAlert = LONGEST_ALERT;
  protected readonly alertFreeStreak = ALERT_FREE_STREAK;
  protected readonly alertFreePeriod = ALERT_FREE_PERIOD;
  protected readonly streakWithAlerts = STREAK_WITH_ALERTS;
  protected readonly weekdayProbability = WEEKDAY_PROBABILITY;
  protected readonly weekdayAverage = WEEKDAY_AVERAGE;
  protected readonly yearlyDuration = YEARLY_DURATION;
  protected readonly compareDate = COMPARE_DATE;
  protected readonly dateStatistics = DATE_STATISTICS;
  protected readonly selected = signal<string>(QUESTIONS[0]);

  constructor() {
    this.history.load();
  }

  protected select(change: MatSelectionListChange): void {
    this.selected.set(change.options[0].value as string);
  }
}
