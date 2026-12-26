import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { FOUNDERS, MOMENTUM_COMPANIES, OPPORTUNITIES } from './dashboard-data';
import type { Opportunity } from './dashboard-data';

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  protected readonly sectors = [...new Set(OPPORTUNITIES.map(({ sector }) => sector))]
    .sort()
    .map((label) => ({ label, value: label.toLowerCase() }));
  protected readonly momentumCompanies = MOMENTUM_COMPANIES;
  protected readonly founders = FOUNDERS;
  protected readonly selectedSector = signal('all');
  protected readonly watchlist = signal<readonly Opportunity[]>([]);
  protected readonly watchlistWarning = signal('');

  protected readonly visibleOpportunities = computed(() => {
    const sector = this.selectedSector();
    return sector === 'all'
      ? OPPORTUNITIES
      : OPPORTUNITIES.filter((opportunity) => opportunity.sector.toLowerCase() === sector);
  });

  protected addToWatchlist(opportunity: Opportunity): void {
    if (this.watchlist().some(({ symbol }) => symbol === opportunity.symbol)) {
      this.watchlistWarning.set(`${opportunity.name} is already on your watchlist.`);
      return;
    }

    this.watchlistWarning.set('');
    this.watchlist.update((items) => [...items, opportunity]);
  }
}
