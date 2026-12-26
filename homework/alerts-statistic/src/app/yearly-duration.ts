import { Component, computed, inject } from '@angular/core';
import { AlertHistory } from './alert-history';
import { AnswerTable, Row } from './answer-table';
import { formatChange, formatDuration, formatYear } from './format';
import { YearDurations, yearlyDurations } from './yearly-durations';

// The change of the average from the year before to this one. One division at the end: the
// difference of two divided averages can miss an exact half.
function changeFrom(before: YearDurations | undefined, { sum, count }: YearDurations): string {
  if (!before?.count || !count) return '–';
  const difference = sum * before.count - before.sum * count;
  return formatChange(difference, count * before.count, before.sum * count);
}

@Component({
  imports: [AnswerTable],
  selector: 'app-yearly-duration',
  template: `<app-answer-table
    [headings]="['Year', 'Average duration', 'Change from previous year']"
    [rows]="rows()"
  />`,
})
export class YearlyDuration {
  private readonly history = inject(AlertHistory);
  protected readonly rows = computed<readonly Row[]>(() => {
    const days = this.history.days();
    if (!days) return [];
    const years = yearlyDurations(this.history.alerts(), days);
    return years.map((found, index) => [
      formatYear(found.year, found.whole),
      found.count ? formatDuration(found.sum / found.count) : 'No alerts',
      changeFrom(years[index - 1], found),
    ]);
  });
}
