import { Component, computed, input } from '@angular/core';
import { AnswerTable, Row } from './answer-table';

/** A row of a ranking: a text for each heading. Its place is its position in the list. */
export type Ranked = Row;

@Component({
  imports: [AnswerTable],
  selector: 'app-ranking',
  template: `<app-answer-table [headings]="tableHeadings()" [rows]="tableRows()" />`,
})
export class Ranking {
  readonly headings = input.required<readonly string[]>();
  readonly rows = input.required<readonly Ranked[]>();
  protected readonly tableHeadings = computed<readonly string[]>(() => [
    'Place',
    ...this.headings(),
  ]);
  protected readonly tableRows = computed<readonly Row[]>(() =>
    this.rows().map((row, index) => [`${index + 1}`, ...row]),
  );
}
