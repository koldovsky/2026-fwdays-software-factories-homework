import { Component, computed, input, output } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import {
  DateAdapter,
  ErrorStateMatcher,
  MAT_DATE_FORMATS,
  MAT_DATE_LOCALE,
} from '@angular/material/core';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatInputModule } from '@angular/material/input';
import { DAY_FORMATS, DayAdapter, toDate, toDay } from './day-adapter';
import { CompleteDays } from './days';
import { formatDay } from './format';

/**
 * A field and a calendar for one of the complete days, with a message for any other text. Not
 * shown without a complete day.
 */
@Component({
  imports: [MatDatepickerModule, MatInputModule, ReactiveFormsModule],
  providers: [
    { provide: MAT_DATE_LOCALE, useValue: 'en-GB' },
    { provide: DateAdapter, useClass: DayAdapter },
    { provide: MAT_DATE_FORMATS, useValue: DAY_FORMATS },
  ],
  selector: 'app-day-picker',
  // One width, so that the calendar button does not move when the message appears. It holds the
  // longest message on one line.
  styles: `
    mat-form-field {
      width: 26rem;
      max-width: 100%;
    }
  `,
  template: `
    @if (days().first <= days().last) {
      <mat-form-field subscriptSizing="dynamic">
        <mat-label>Date</mat-label>
        <input
          matInput
          [formControl]="date"
          [matDatepicker]="calendar"
          [min]="min()"
          [max]="max()"
          [errorStateMatcher]="atOnce"
        />
        <mat-datepicker-toggle matIconSuffix [for]="calendar" />
        <mat-datepicker #calendar />
        <mat-error>{{ message() }}</mat-error>
      </mat-form-field>
    }
  `,
})
export class DayPicker {
  readonly days = input.required<CompleteDays>();
  /** The picked day `YYYY-MM-DD`, or null if the field holds none of the complete days. */
  readonly picked = output<string | null>();

  protected readonly date = new FormControl<Date | null>(null);
  protected readonly min = computed<Date>(() => toDate(this.days().first));
  protected readonly max = computed<Date>(() => toDate(this.days().last));
  protected readonly message = computed<string>(
    () => `Choose a date from ${formatDay(this.days().first)} to ${formatDay(this.days().last)}.`,
  );
  // With every change of the text, not only after the field was left.
  protected readonly atOnce: ErrorStateMatcher = {
    isErrorState: () => this.date.invalid,
  };

  constructor() {
    // The status changes with every input, also when `dateInput` of Material is not emitted: when
    // a text that is not a date follows an empty field or another such text.
    this.date.statusChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      const { value, valid } = this.date;
      this.picked.emit(valid && value ? toDay(value) : null);
    });
  }
}
