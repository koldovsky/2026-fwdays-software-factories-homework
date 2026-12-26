import { Component, input } from '@angular/core';
import { MatTableModule } from '@angular/material/table';

/** A row of a ranking. Its place is its position in the list. */
export interface Ranked {
  label: string;
  value: string;
}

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
        <ng-container matColumnDef="label">
          <th mat-header-cell *matHeaderCellDef>{{ labelHeading() }}</th>
          <td mat-cell *matCellDef="let row">{{ row.label }}</td>
        </ng-container>
        <ng-container matColumnDef="value">
          <th mat-header-cell *matHeaderCellDef>{{ valueHeading() }}</th>
          <td mat-cell *matCellDef="let row">{{ row.value }}</td>
        </ng-container>
        <tr mat-header-row *matHeaderRowDef="columns"></tr>
        <tr mat-row *matRowDef="let row; columns: columns"></tr>
      </table>
    }
  `,
})
export class Ranking {
  readonly labelHeading = input.required<string>();
  readonly valueHeading = input.required<string>();
  readonly rows = input.required<readonly Ranked[]>();
  protected readonly columns = ['place', 'label', 'value'];
}
