import { HttpClient } from '@angular/common/http';
import { Service, inject, signal } from '@angular/core';
import { finalize, map } from 'rxjs';
import { Alert, readRecords, toAlerts } from './alerts';
import { CompleteDays, completeDays } from './days';

@Service()
export class AlertHistory {
  private readonly http = inject(HttpClient);
  private readonly loadState = signal<'loading' | 'failed' | 'loaded'>('loading');
  readonly state = this.loadState.asReadonly();
  private readonly loadedAlerts = signal<readonly Alert[]>([]);
  readonly alerts = this.loadedAlerts.asReadonly();
  private readonly loadedDays = signal<CompleteDays | null>(null);
  readonly days = this.loadedDays.asReadonly();
  private running = false;

  // While one load runs, another does nothing: a fast second click sends no second request.
  load(): void {
    if (this.running) return;
    this.running = true;
    this.loadState.set('loading');
    this.http
      .get('/api/air-alert/history', { headers: { Accept: 'application/json' } })
      .pipe(
        map((body) => {
          // Read the clock first: midnight may pass while thousands of records are read.
          const loadedAt = Date.now();
          const records = readRecords(body);
          return { days: completeDays(records, loadedAt), alerts: toAlerts(records) };
        }),
        finalize(() => (this.running = false)),
      )
      .subscribe({
        next: ({ days, alerts }) => {
          this.loadedDays.set(days);
          this.loadedAlerts.set(alerts);
          this.loadState.set('loaded');
        },
        error: () => this.loadState.set('failed'),
      });
  }
}
