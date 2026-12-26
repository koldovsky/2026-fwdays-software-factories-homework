import { TestBed } from '@angular/core/testing';
import { App } from './app';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render title', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('Investment Decision Dashboard');
  });

  it('filters opportunities by sector and restores all ten when cleared', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const dashboard = fixture.nativeElement as HTMLElement;
    const filter = dashboard.querySelector<HTMLSelectElement>('[data-testid="sector-filter"]')!;
    const visibleSectors = () => Array.from(
      dashboard.querySelectorAll('[data-testid="opportunity-row"] .sector'),
      (sector) => sector.textContent,
    );

    const allSectors = visibleSectors();
    expect(allSectors.length).toBe(10);

    for (const option of Array.from(filter.options).slice(1)) {
      filter.value = option.value;
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      fixture.detectChanges();
      const expectedSectors = allSectors.filter((sector) => sector === option.text);
      expect(expectedSectors.length).toBeGreaterThan(0);
      expect(visibleSectors()).toEqual(expectedSectors);
      expect(filter.value).toBe(option.value);
    }

    filter.value = 'all';
    filter.dispatchEvent(new Event('change', { bubbles: true }));
    fixture.detectChanges();
    expect(visibleSectors()).toEqual(allSectors);
  });

  it('keeps only one watchlist entry when the same opportunity is added twice', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const dashboard = fixture.nativeElement as HTMLElement;
    const buttons = dashboard.querySelectorAll<HTMLButtonElement>('[data-testid="watchlist-add-btn"]');
    const entries = () => dashboard.querySelectorAll('[data-testid="watchlist-item"]');
    const warning = () => dashboard.querySelector('[data-testid="watchlist-warning"]');

    buttons[0].click();
    fixture.detectChanges();
    expect(entries().length).toBe(1);
    expect(warning()).toBeNull();

    buttons[0].click();
    fixture.detectChanges();
    expect(entries().length).toBe(1);
    expect(warning()?.textContent).toContain('already');

    buttons[1].click();
    fixture.detectChanges();
    expect(entries().length).toBe(2);
    expect(warning()).toBeNull();
  });
});
