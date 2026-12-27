import { Component, computed, input } from '@angular/core';
import { MatTableModule } from '@angular/material/table';

/** A row of a table: a text for each heading. */
export type Row = readonly string[];

/** The table of an answer: headings and rows of texts. Not shown without rows. */
@Component({
  imports: [MatTableModule],
  selector: 'app-answer-table',
  template: `
    @if (rows().length) {
      <table mat-table [dataSource]="rows()">
        @for (heading of headings(); track $index; let column = $index) {
          <ng-container [matColumnDef]="'column' + column">
            <th mat-header-cell *matHeaderCellDef>{{ heading }}</th>
            <td mat-cell *matCellDef="let row">{{ row[column] }}</td>
          </ng-container>
        }
        <tr mat-header-row *matHeaderRowDef="columns()"></tr>
        <tr mat-row *matRowDef="let row; columns: columns()"></tr>
      </table>
    }
  `,
})
export class AnswerTable {
  readonly headings = input.required<readonly string[]>();
  readonly rows = input.required<readonly Row[]>();
  protected readonly columns = computed<string[]>(() =>
    this.headings().map((_, column) => `column${column}`),
  );
}
