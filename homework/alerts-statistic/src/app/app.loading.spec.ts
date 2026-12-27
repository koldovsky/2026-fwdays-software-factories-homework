import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { App } from './app';

// The 10 labels of US-001, written out so that the app cannot decide what is checked.
const LABELS = [
  'Worst day by total alert time',
  'Day with the longest single alert',
  'Longest alert-free streak',
  'Longest alert-free period',
  'Longest streak with alerts',
  'Days of the week by alert probability',
  'Days of the week by average total alert time',
  'Average alert duration by year',
  'Compare a date with yearly averages',
  'Statistics for a date',
];

const HISTORY = {
  items: [
    { state: 0, causes: [], created_at: '2024-02-05 11:00:00' },
    { state: 1, causes: ['drone'], created_at: '2024-02-05 10:00:00' },
  ],
};

const VALID = HISTORY.items[0];

// A valid record beside the bad one: one bad record must fail the whole load.
const withRecord = (bad: unknown) => (request: TestRequest) =>
  request.flush({ items: [VALID, bad] });
const withBody = (body: string | object | null) => (request: TestRequest) => request.flush(body);
const withCreatedAt = (created_at: unknown) => withRecord({ state: 0, causes: [], created_at });

const FAILURES: [string, (request: TestRequest) => void][] = [
  ['a network error', (request) => request.error(new ProgressEvent('error'))],
  // The history itself with the error status: the status alone must fail the load.
  ['status 500', (request) => request.flush(HISTORY, { status: 500, statusText: 'Server Error' })],
  ['a body that is not JSON', withBody('<root><items></items></root>')],
  ['an empty list of records', withBody({ items: [] })],
  ['a body that is null', withBody(null)],
  ['a list instead of an object', withBody([VALID])],
  ['an object without items', withBody({})],
  ['items that are not a list', withBody({ items: { 0: VALID } })],
  ['a record that is not an object', withRecord(null)],
  ['a record without causes', withRecord({ state: 0, created_at: '2024-02-05 12:00:00' })],
  [
    'causes that are not a list',
    withRecord({ state: 1, causes: 'drone', created_at: '2024-02-05 12:00:00' }),
  ],
  [
    'a cause that is not a text',
    withRecord({ state: 1, causes: ['drone', 1], created_at: '2024-02-05 12:00:00' }),
  ],
  ['state 2', withRecord({ state: 2, causes: [], created_at: '2024-02-05 12:00:00' })],
  ['state as a text', withRecord({ state: '1', causes: [], created_at: '2024-02-05 12:00:00' })],
  ['a record without state', withRecord({ causes: [], created_at: '2024-02-05 12:00:00' })],
  ['a record without created_at', withRecord({ state: 0, causes: [] })],
  ['created_at that is not a text', withCreatedAt(['2024-02-05 12:00:00'])],
  ['created_at in another form', withCreatedAt('2024-02-05T12:00:00')],
  ['created_at with a time zone after it', withCreatedAt('2024-02-05 12:00:00Z')],
  ['created_at with text before it', withCreatedAt('on 2024-02-05 12:00:00')],
  ['30 February', withCreatedAt('2024-02-30 12:00:00')],
  ['month 13', withCreatedAt('2024-13-05 12:00:00')],
  ['hour 24', withCreatedAt('2024-02-05 24:00:00')],
  ['minute 60', withCreatedAt('2024-02-05 12:60:00')],
  ['second 60', withCreatedAt('2024-02-05 12:00:60')],
  ['a time that the clocks skip', withCreatedAt('2024-03-31 03:30:00')],
  // An end with no alert before it is ignored, but it must still be readable.
  [
    'a date that does not exist, in a record the alerts do not use',
    withCreatedAt('2023-02-30 12:00:00'),
  ],
];

// An open request keeps `whenStable()` waiting, so these tests update the page by hand.
function open() {
  const fixture = TestBed.createComponent(App);
  fixture.detectChanges();
  const page = fixture.nativeElement as HTMLElement;
  const http = TestBed.inject(HttpTestingController);

  const select = (label: string) => {
    const tabs = Array.from(page.querySelectorAll<HTMLElement>('[role="option"]'));
    tabs.find((tab) => tab.textContent?.trim() === label)!.click();
    fixture.detectChanges();
  };

  return {
    page,
    http,
    select,
    update: () => fixture.detectChanges(),
    heading: () => page.querySelector('main h1')?.textContent?.trim(),
    indicator: () => page.querySelector('main h1 ~ mat-progress-spinner'),
    message: () => page.querySelector('[role="alert"]'),
    buttons: () => Array.from(page.querySelectorAll('button')),
  };
}

describe('App loading the alert history', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
  });

  it('US-002-AC1: while loading, every tab shows its heading and the progress indicator, without an error', () => {
    const app = open();

    for (const label of LABELS) {
      app.select(label);

      expect(app.heading()).toBe(label);
      expect(app.indicator()).not.toBeNull();
      expect(app.indicator()!.getAttribute('mode')).toBe('indeterminate');
      expect(app.indicator()!.getAttribute('aria-label')).toBeTruthy();
      expect(app.message()).toBeNull();
      expect(app.buttons()).toEqual([]);
    }
  });

  it('US-002-AC1: removes the progress indicator when loading succeeds', () => {
    const app = open();
    expect(app.indicator()).not.toBeNull();

    app.http.expectOne('/api/air-alert/history').flush(HISTORY);
    app.update();

    expect(app.page.querySelector('mat-progress-spinner')).toBeNull();
    expect(app.message()).toBeNull();
    expect(app.buttons()).toEqual([]);
  });

  it('US-002-AC2: sends exactly one request when it opens, and none when the tabs are selected', () => {
    const app = open();

    const requests = app.http.match(() => true);
    expect(requests).toHaveLength(1);
    const { request } = requests[0];
    expect(request.method).toBe('GET');
    expect(request.urlWithParams).toBe('/api/air-alert/history');
    expect(request.headers.get('Accept')).toBe('application/json');

    LABELS.forEach(app.select);
    expect(app.http.match(() => true)).toHaveLength(0);

    requests[0].flush(HISTORY);
    app.update();
    LABELS.forEach(app.select);
    expect(app.http.match(() => true)).toHaveLength(0);
  });

  it.each(FAILURES)('US-002-AC3: on %s, every tab shows the error and "Retry"', (_name, answer) => {
    const app = open();

    answer(app.http.expectOne('/api/air-alert/history'));
    app.update();

    for (const label of LABELS) {
      app.select(label);

      expect(app.heading()).toBe(label);
      expect(app.message()?.textContent?.trim()).toBe('The alert history could not be loaded.');
      expect(app.page.querySelector('main h1 ~ [role="alert"]')).toBe(app.message());
      expect(app.buttons().map((button) => button.textContent?.trim())).toEqual(['Retry']);
      const [retry] = app.buttons();
      expect(retry.matches('main h1 ~ button.mat-mdc-button-base')).toBe(true);
      expect(retry.type).toBe('button');
      expect(app.page.querySelector('mat-progress-spinner')).toBeNull();
    }
  });

  it('US-002-AC8: loads records with unknown causes without showing an error', () => {
    const app = open();

    app.http.expectOne('/api/air-alert/history').flush({
      items: [
        { state: 1, causes: ['drone', 'missile-drone'], created_at: '2024-02-05 10:00:00' },
        { state: 1, causes: ['something-new'], created_at: '2024-02-05 10:20:00' },
        { state: 0, causes: [], created_at: '2024-02-05 11:00:00' },
      ],
    });
    app.update();

    expect(app.message()).toBeNull();
    expect(app.buttons()).toEqual([]);
    expect(app.page.querySelector('mat-progress-spinner')).toBeNull();
  });

  // Opens the app, lets the first request fail, and returns the "Retry" button.
  function failed() {
    const app = open();
    app.http.expectOne('/api/air-alert/history').error(new ProgressEvent('error'));
    app.update();
    const retry = app.buttons().find((button) => button.textContent?.trim() === 'Retry')!;
    return { ...app, retry };
  }

  // Exactly one new request, and only the progress indicator under the heading.
  function expectOneNewRequest(app: ReturnType<typeof open>) {
    const requests = app.http.match(() => true);
    expect(requests.map(({ request }) => request.urlWithParams)).toEqual([
      '/api/air-alert/history',
    ]);
    expect(app.indicator()).not.toBeNull();
    expect(app.message()).toBeNull();
    expect(app.buttons()).toEqual([]);
    return requests[0];
  }

  it('US-002-AC4: "Retry" sends one new request and shows the indicator until it succeeds', () => {
    const app = failed();

    app.retry.click();
    app.update();
    const request = expectOneNewRequest(app);

    request.flush(HISTORY);
    app.update();
    expect(app.message()).toBeNull();
    expect(app.buttons()).toEqual([]);
    expect(app.page.querySelector('mat-progress-spinner')).toBeNull();
  });

  it('US-002-AC4: shows the message and "Retry" again when the new request fails', () => {
    const app = failed();

    app.retry.click();
    app.update();
    expectOneNewRequest(app).flush('', { status: 500, statusText: 'Server Error' });
    app.update();

    expect(app.message()?.textContent?.trim()).toBe('The alert history could not be loaded.');
    expect(app.buttons().map((button) => button.textContent?.trim())).toEqual(['Retry']);
    expect(app.page.querySelector('mat-progress-spinner')).toBeNull();

    // And it can be tried once more.
    app.buttons()[0].click();
    app.update();
    expectOneNewRequest(app);
  });

  it('US-002-AC4: two clicks on "Retry" before the page changes send one request', () => {
    const app = failed();

    app.retry.click();
    app.retry.click();
    app.update();

    expectOneNewRequest(app);
  });

  it('US-002-AC10: loads a record with five causes, and no tab shows an error or the indicator', () => {
    const app = open();

    app.http.expectOne('/api/air-alert/history').flush({
      items: [
        {
          state: 1,
          causes: ['drone', 'ballistic', 'missile', 'massive-drone', 'drone'],
          created_at: '2024-02-05 10:00:00',
        },
      ],
    });
    app.update();

    for (const label of LABELS) {
      app.select(label);

      expect(app.heading()).toBe(label);
      expect(app.message()).toBeNull();
      // The button that opens the calendar of a date field (US-009) is not about loading.
      const others = app.buttons().filter((button) => !button.closest('mat-datepicker-toggle'));
      expect(others).toEqual([]);
      expect(app.page.querySelector('mat-progress-spinner')).toBeNull();
    }
  });
});
