import { Component, computed, input } from '@angular/core';
import { MatTableModule } from '@angular/material/table';

/** A row of a ranking: a text for each heading. Its place is its position in the list. */
export type Ranked = readonly string[];

@Component({
  imports: [MatTableModule],
  selector: 'app-ranking',
  template: `
    @if (rows().length) {
      <table mat-table [dataSource]="rows()">
        <ng-container matColumnDef="place">
          <th mat-header-cell *matHeaderCellDef>Place</th>
          <td mat-cell *matCellDef="let row; let index = index">{{ index + 1 }}</td>
        </ng-container>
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
export class Ranking {
  readonly headings = input.required<readonly string[]>();
  readonly rows = input.required<readonly Ranked[]>();
  protected readonly columns = computed(() => [
    'place',
    ...this.headings().map((_, column) => `column${column}`),
  ]);
}
