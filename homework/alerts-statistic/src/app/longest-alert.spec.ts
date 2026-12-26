import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { App } from './app';

/** An alert as Kyiv times, `YYYY-MM-DD HH:mm` with optional seconds. No end: it has not ended. */
type Alert = [start: string, end?: string];

const record = (time: string, state: 0 | 1) => ({
  state,
  causes: [],
  created_at: time.length === 16 ? `${time}:00` : time,
});

const records = (alerts: Alert[]) =>
  alerts.flatMap(([start, end]) => [record(start, 1), ...(end ? [record(end, 0)] : [])]);

// The table of the example of the story.
const EXAMPLE: Alert[] = [
  ['2024-04-29 08:00', '2024-04-29 20:00'],
  ['2024-05-02 10:00', '2024-05-02 15:00'],
  ['2024-05-02 17:00', '2024-05-02 21:30'],
  ['2024-05-05 22:00', '2024-05-06 02:00'],
  ['2024-05-09 10:00', '2024-05-09 13:30'],
  ['2024-05-14 10:00', '2024-05-14 13:30'],
  ['2024-05-20 05:00', '2024-05-20 11:00'],
];

// The example is loaded on 20 May 2024 at 12:00 in Kyiv.
const LOADED = '2024-05-20T09:00:00Z';

// The rows of the example, written out from US-004-AC1.
const AC1_ROWS = [
  ['1', '2 May 2024', '5 h 0 min'],
  ['2', '5 May 2024', '4 h 0 min'],
  ['3', '14 May 2024', '3 h 30 min'],
];

// The example without the alerts that started on these days.
const without = (...days: string[]) =>
  EXAMPLE.filter(([start]) => !days.some((day) => start.startsWith(day)));

const TAB = 'Day with the longest single alert';
const FIRST_TAB = 'Worst day by total alert time';

// The labels of US-001 except this question's, written out so that the app cannot decide what
// is checked.
const OTHER_TABS = [
  'Longest alert-free streak',
  'Longest alert-free period',
  'Longest streak with alerts',
  'Days of the week by alert probability',
  'Days of the week by average total alert time',
  'Average alert duration by year',
  'Compare a date with yearly averages',
  'Statistics for a date',
  FIRST_TAB,
];

// An open request keeps `whenStable()` waiting, so these tests update the page by hand.
// The page is opened on the tab of this question.
function open() {
  const fixture = TestBed.createComponent(App);
  fixture.detectChanges();
  const page = fixture.nativeElement as HTMLElement;
  const http = TestBed.inject(HttpTestingController);
  const update = () => fixture.detectChanges();
  const request = () => http.expectOne('/api/air-alert/history');
  const texts = (elements: Iterable<Element>) =>
    Array.from(elements, (element) => element.textContent?.trim());
  const select = (label: string) => {
    const tabs = Array.from(page.querySelectorAll<HTMLElement>('[role="option"]'));
    tabs.find((tab) => tab.textContent?.trim() === label)!.click();
    update();
  };
  select(TAB);

  return {
    page,
    request,
    update,
    select,
    answer(items: ReturnType<typeof record>[]) {
      request().flush({ items });
      update();
    },
    // The table has to be under the heading of the result area.
    headings: () => texts(page.querySelectorAll('main h1 ~ * table th')),
    rows: () =>
      Array.from(page.querySelectorAll('main h1 ~ * table tbody tr'), (row) =>
        texts(row.querySelectorAll('td')),
      ),
  };
}

// The rows of the table after these records were loaded.
function rowsFor(items: ReturnType<typeof record>[]) {
  const app = open();
  app.answer(items);
  return app.rows();
}

describe('App day with the longest single alert', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(LOADED));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('US-004-AC3: without the alerts of 9 and 14 May, lists only 2 May and 5 May', () => {
    expect(rowsFor(records(without('2024-05-09', '2024-05-14')))).toEqual([
      ['1', '2 May 2024', '5 h 0 min'],
      ['2', '5 May 2024', '4 h 0 min'],
    ]);
  });

  it('US-004-AC1: gives a day its longest alert, also when that is not its first or last one', () => {
    const alerts: Alert[] = [
      ['2024-04-29 08:00', '2024-04-29 09:00'],
      ['2024-05-02 08:00', '2024-05-02 09:00'],
      ['2024-05-02 10:00', '2024-05-02 13:00'],
      ['2024-05-02 15:00', '2024-05-02 17:00'],
    ];

    expect(rowsFor(records(alerts))).toEqual([['1', '2 May 2024', '3 h 0 min']]);
  });

  it('US-004-AC1: gives nothing to the day on which an alert of the day of the earliest record ended', () => {
    const alerts: Alert[] = [
      ['2024-04-29 20:00', '2024-04-30 08:00'],
      ['2024-05-02 10:00', '2024-05-02 11:00'],
    ];

    expect(rowsFor(records(alerts))).toEqual([['1', '2 May 2024', '1 h 0 min']]);
  });

  it('US-004-AC1: shows the table of this question on its own tab only, and the first tab keeps its own', () => {
    const app = open();
    app.answer(records(EXAMPLE));
    const tables = () =>
      Array.from(app.page.querySelectorAll('table')).filter(
        (table) =>
          Array.from(table.querySelectorAll('th'), (th) => th.textContent?.trim()).join() ===
          'Place,Date,Longest alert',
      );
    expect(tables()).toHaveLength(1);

    for (const label of OTHER_TABS) {
      app.select(label);
      expect(tables()).toHaveLength(0);
    }
    expect(app.headings()).toEqual(['Place', 'Date', 'Total alert time']);

    app.select(TAB);
    expect(tables()).toHaveLength(1);
  });

  it('US-004-AC1: lists for the example exactly the three rows of the story, with their headings', () => {
    const app = open();
    app.answer(records(EXAMPLE));

    expect(app.headings()).toEqual(['Place', 'Date', 'Longest alert']);
    expect(app.rows()).toEqual(AC1_ROWS);
  });

  it('US-004-AC2: with an alert from 19 May into the day of loading, lists it first and drops 14 May', () => {
    const alerts: Alert[] = [...without('2024-05-20'), ['2024-05-19 20:00', '2024-05-20 06:00']];

    expect(rowsFor(records(alerts))).toEqual([
      ['1', '19 May 2024', '10 h 0 min'],
      ['2', '2 May 2024', '5 h 0 min'],
      ['3', '5 May 2024', '4 h 0 min'],
    ]);
  });

  it('US-004-AC4: does not count an alert that has not ended, and keeps the rows of the example', () => {
    const alerts: Alert[] = [...without('2024-05-20'), ['2024-05-19 22:00']];

    expect(rowsFor(records(alerts))).toEqual(AC1_ROWS);
  });

  it('US-004-AC4: does not count an unfinished alert that would win if it ran until midnight', () => {
    // From 19 May 10:00 to midnight are 14 hours, more than any alert of the example.
    const alerts: Alert[] = [...without('2024-05-20'), ['2024-05-19 10:00']];

    expect(rowsFor(records(alerts))).toEqual(AC1_ROWS);
  });

  it('US-004-AC1: orders durations that are written alike by their real length', () => {
    // 60 min 10 s, 60 min 20 s and 60 min 5 s.
    const alerts: Alert[] = [
      ['2024-04-29 08:00', '2024-04-29 09:00'],
      ['2024-05-01 10:00:00', '2024-05-01 11:00:10'],
      ['2024-05-02 10:00:00', '2024-05-02 11:00:20'],
      ['2024-05-03 10:00:00', '2024-05-03 11:00:05'],
    ];

    expect(rowsFor(records(alerts))).toEqual([
      ['1', '2 May 2024', '1 h 0 min'],
      ['2', '1 May 2024', '1 h 0 min'],
      ['3', '3 May 2024', '1 h 0 min'],
    ]);
  });

  it('US-004-AC1: rounds half a minute up, and writes a duration under an hour in minutes only', () => {
    // 44 min 29 s, 44 min 30 s and 59 min 30 s.
    const alerts: Alert[] = [
      ['2024-04-29 08:00', '2024-04-29 09:00'],
      ['2024-05-01 10:00:00', '2024-05-01 10:44:29'],
      ['2024-05-02 10:00:00', '2024-05-02 10:44:30'],
      ['2024-05-03 10:00:00', '2024-05-03 10:59:30'],
    ];

    expect(rowsFor(records(alerts))).toEqual([
      ['1', '3 May 2024', '1 h 0 min'],
      ['2', '2 May 2024', '45 min'],
      ['3', '1 May 2024', '44 min'],
    ]);
  });

  it('US-004-AC5: shows no list while the history is loading', () => {
    const app = open();

    expect(app.page.querySelector('mat-progress-spinner')).not.toBeNull();
    expect(app.page.querySelector('table')).toBeNull();
  });

  // Opens the app on the tab of this question and lets the first request fail.
  function failed() {
    const app = open();
    app.request().error(new ProgressEvent('error'));
    app.update();
    return app;
  }

  it('US-004-AC5: shows no list after loading failed', () => {
    const app = failed();

    expect(app.page.querySelector('[role="alert"]')).not.toBeNull();
    expect(app.page.querySelector('table')).toBeNull();
  });

  it('US-004-AC5: shows no list during a retry, and shows it after success', () => {
    const app = failed();

    app.page.querySelector('button')!.click();
    app.update();
    expect(app.page.querySelector('mat-progress-spinner')).not.toBeNull();
    expect(app.page.querySelector('table')).toBeNull();

    app.answer(records(EXAMPLE));
    expect(app.rows()).toEqual(AC1_ROWS);
  });

  it('US-004-AC4: does not list a day whose only alert has not ended, when there is room for it', () => {
    const alerts: Alert[] = [
      ['2024-04-29 08:00', '2024-04-29 09:00'],
      ['2024-05-02 10:00', '2024-05-02 11:00'],
      ['2024-05-05 10:00'],
    ];

    expect(rowsFor(records(alerts))).toEqual([['1', '2 May 2024', '1 h 0 min']]);
  });

  it('US-004-AC1: counts an alert that started on the first complete day', () => {
    const alerts: Alert[] = [
      ['2024-04-29 08:00', '2024-04-29 09:00'],
      ['2024-04-30 10:00', '2024-04-30 12:00'],
    ];

    expect(rowsFor(records(alerts))).toEqual([['1', '30 April 2024', '2 h 0 min']]);
  });

  // The first check of each test makes sure that the time zone of the computer really was
  // set: its offset on 1 January 2024, in minutes.
  describe.each([
    ['UTC', 0],
    ['Europe/Kyiv', -120],
    ['America/New_York', 300],
  ])('on a computer set to %s', (zone, offset) => {
    beforeEach(() => {
      vi.stubEnv('TZ', zone);
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('US-004-AC2: gives 30 March the real length of an alert into 31 March, when the clocks go forward', () => {
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);
      const items = records([
        ['2024-03-01 08:00', '2024-03-01 09:00'],
        ['2024-03-30 22:00', '2024-03-31 05:00'],
      ]);

      expect(rowsFor(items)).toEqual([['1', '30 March 2024', '6 h 0 min']]);
    });
  });
});
