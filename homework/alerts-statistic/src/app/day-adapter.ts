import { Injectable } from '@angular/core';
import { MatDateFormats, NativeDateAdapter } from '@angular/material/core';
import { parseDay } from './format';
import { kyivDayOf } from './kyiv-time';

// A JavaScript date only carries the year, the month and the day of a day `YYYY-MM-DD`, at the
// computer's local midnight. So the time zone of the computer does not matter.

export function toDate(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}

export function toDay(date: Date): string {
  const part = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
}

/** The native adapter of Material, but strict about typed text and safe in every time zone. */
@Injectable()
export class DayAdapter extends NativeDateAdapter {
  // Material gives the text of the field.
  override parse(text: string): Date | null {
    // Only a really empty field is nothing: spaces are a text that is not a date.
    if (!text) return null;
    const day = parseDay(text);
    return day ? toDate(day) : this.invalid();
  }

  override today(): Date {
    return toDate(kyivDayOf(Date.now()));
  }

  // The native one goes through UTC, and gives the day before in zones east of UTC.
  override toIso8601(date: Date): string {
    return toDay(date);
  }
}

/** Dates as "3 January 2024" with the locale `en-GB`. */
export const DAY_FORMATS: MatDateFormats = {
  parse: { dateInput: null },
  display: {
    dateInput: { day: 'numeric', month: 'long', year: 'numeric' },
    monthYearLabel: { month: 'short', year: 'numeric' },
    dateA11yLabel: { day: 'numeric', month: 'long', year: 'numeric' },
    monthYearA11yLabel: { month: 'long', year: 'numeric' },
  },
};
