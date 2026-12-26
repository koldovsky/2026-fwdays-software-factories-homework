import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { App } from './app';

/** An alert as Kyiv times, `YYYY-MM-DD HH:mm`. No end: it has not ended. */
type Alert = [start: string, end?: string];

const record = (time: string, state: 0 | 1) => ({ state, causes: [], created_at: `${time}:00` });

const records = (alerts: Alert[]) =>
  alerts.flatMap(([start, end]) => [record(start, 1), ...(end ? [record(end, 0)] : [])]);

// The table of the example of the story.
const EXAMPLE: Alert[] = [
  ['2024-05-31 10:00', '2024-05-31 11:00'],
  ['2024-06-03 10:00', '2024-06-03 11:00'],
  ['2024-06-04 10:00', '2024-06-04 11:00'],
  ['2024-06-04 20:00', '2024-06-04 21:00'],
  ['2024-06-05 10:00', '2024-06-05 11:00'],
  ['2024-06-10 10:00', '2024-06-10 11:00'],
  ['2024-06-13 22:00', '2024-06-14 01:00'],
  ['2024-06-16 10:00', '2024-06-16 11:00'],
  ['2024-06-17 10:00', '2024-06-17 11:00'],
  ['2024-06-21 08:00', '2024-06-21 09:00'],
];

// The example is loaded on 21 June 2024 at 12:00 in Kyiv.
const LOADED = '2024-06-21T09:00:00Z';

// The example without the alerts that started on these days.
const without = (...days: string[]) =>
  EXAMPLE.filter(([start]) => !days.some((day) => start.startsWith(day)));

const FREE_TAB = 'Longest alert-free streak';
const ALERT_TAB = 'Longest streak with alerts';

// The labels of US-001 except the two of this story, written out so that the app cannot decide
// what is checked.
const OTHER_TABS = [
  'Longest alert-free period',
  'Days of the week by alert probability',
  'Days of the week by average total alert time',
  'Average alert duration by year',
  'Compare a date with yearly averages',
  'Statistics for a date',
  'Worst day by total alert time',
  'Day with the longest single alert',
];

// The rows of the example, written out from US-005-AC1 and AC2.
const AC1_ROWS = [
  ['1', '6 June 2024 – 9 June 2024', '4 days'],
  ['2', '18 June 2024 – 20 June 2024', '3 days'],
  ['3', '11 June 2024 – 12 June 2024', '2 days'],
];
const AC2_ROWS = [
  ['1', '3 June 2024 – 5 June 2024', '3 days'],
  ['2', '16 June 2024 – 17 June 2024', '2 days'],
  ['3', '13 June 2024 – 14 June 2024', '2 days'],
];

// An open request keeps `whenStable()` waiting, so these tests update the page by hand.
function open(tab: string) {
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
    tabs.find((option) => option.textContent?.trim() === label)!.click();
    update();
  };
  select(tab);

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

// The rows of the table of this tab after these alerts were loaded.
function rowsFor(tab: string, alerts: Alert[]) {
  const app = open(tab);
  app.answer(records(alerts));
  return app.rows();
}

describe('App longest streaks', () => {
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

  it('US-005-AC4: without the alerts of 10, 16 and 17 June, lists only two streaks with alerts', () => {
    expect(rowsFor(ALERT_TAB, without('2024-06-10', '2024-06-16', '2024-06-17'))).toEqual([
      ['1', '3 June 2024 – 5 June 2024', '3 days'],
      ['2', '13 June 2024 – 14 June 2024', '2 days'],
    ]);
  });

  it('US-005-AC5: does not count an alert that has not ended, when there is room for its day', () => {
    const alerts: Alert[] = [
      ...without('2024-06-10', '2024-06-16', '2024-06-17', '2024-06-21'),
      ['2024-06-20 22:00'],
    ];

    expect(rowsFor(ALERT_TAB, alerts)).toEqual([
      ['1', '3 June 2024 – 5 June 2024', '3 days'],
      ['2', '13 June 2024 – 14 June 2024', '2 days'],
    ]);
  });

  it('US-005-AC2: begins a streak on the first complete day, with an alert from the day of the earliest record', () => {
    const alerts: Alert[] = [
      ['2024-05-31 23:00', '2024-06-01 02:00'],
      ['2024-06-02 10:00', '2024-06-02 11:00'],
    ];

    expect(rowsFor(ALERT_TAB, alerts)).toEqual([['1', '1 June 2024 – 2 June 2024', '2 days']]);
  });

  it('US-005-AC2: counts the last complete day of an alert into the day of loading, not that day', () => {
    const alerts: Alert[] = [
      ['2024-05-31 10:00', '2024-05-31 11:00'],
      ['2024-06-19 10:00', '2024-06-19 11:00'],
      ['2024-06-20 22:00', '2024-06-21 01:00'],
    ];

    expect(rowsFor(ALERT_TAB, alerts)).toEqual([['1', '19 June 2024 – 20 June 2024', '2 days']]);
  });

  it('US-005-AC2: counts the days between the midnights of one long alert', () => {
    const alerts: Alert[] = [
      ['2024-05-31 10:00', '2024-05-31 11:00'],
      ['2024-06-05 22:00', '2024-06-07 02:00'],
    ];

    expect(rowsFor(ALERT_TAB, alerts)).toEqual([['1', '5 June 2024 – 7 June 2024', '3 days']]);
  });

  it('US-005-AC1: lists for the example exactly the three alert-free streaks of the story, with their headings', () => {
    const app = open(FREE_TAB);
    app.answer(records(EXAMPLE));

    expect(app.headings()).toEqual(['Place', 'Dates', 'Length']);
    expect(app.rows()).toEqual(AC1_ROWS);
  });

  it('US-005-AC2: lists for the example exactly the three streaks with alerts of the story, with their headings', () => {
    const app = open(ALERT_TAB);
    app.answer(records(EXAMPLE));

    expect(app.headings()).toEqual(['Place', 'Dates', 'Length']);
    expect(app.rows()).toEqual(AC2_ROWS);
  });

  it('US-005-AC3: gives the day that begins when an alert ends at midnight nothing of it, on both tabs', () => {
    const alerts: Alert[] = [...without('2024-06-13'), ['2024-06-13 22:00', '2024-06-14 00:00']];
    const app = open(FREE_TAB);
    app.answer(records(alerts));

    expect(app.rows()).toEqual([
      ['1', '6 June 2024 – 9 June 2024', '4 days'],
      ['2', '18 June 2024 – 20 June 2024', '3 days'],
      ['3', '14 June 2024 – 15 June 2024', '2 days'],
    ]);
    app.select(ALERT_TAB);
    expect(app.rows()).toEqual([
      ['1', '3 June 2024 – 5 June 2024', '3 days'],
      ['2', '16 June 2024 – 17 June 2024', '2 days'],
      ['3', '13 June 2024', '1 day'],
    ]);
  });

  it('US-005-AC5: keeps both lists of the example with an alert that has not ended on the last complete day', () => {
    const alerts: Alert[] = [...without('2024-06-21'), ['2024-06-20 22:00']];
    const app = open(FREE_TAB);
    app.answer(records(alerts));

    expect(app.rows()).toEqual(AC1_ROWS);
    app.select(ALERT_TAB);
    expect(app.rows()).toEqual(AC2_ROWS);
  });

  it('US-005-AC2: of four streaks of the same length, lists the latest three, the latest first', () => {
    const days = ['02', '03', '05', '06', '08', '09', '11', '12'];
    const alerts: Alert[] = [
      ['2024-05-31 10:00', '2024-05-31 11:00'],
      ...days.map((day): Alert => [`2024-06-${day} 10:00`, `2024-06-${day} 11:00`]),
    ];

    expect(rowsFor(ALERT_TAB, alerts)).toEqual([
      ['1', '11 June 2024 – 12 June 2024', '2 days'],
      ['2', '8 June 2024 – 9 June 2024', '2 days'],
      ['3', '5 June 2024 – 6 June 2024', '2 days'],
    ]);
  });

  it('US-005-AC1: shows each of the two tables on its own tab only, and the other tables stay on theirs', () => {
    const app = open(FREE_TAB);
    app.answer(records(EXAMPLE));
    const headings = () =>
      Array.from(app.page.querySelectorAll('table'), (table) =>
        Array.from(table.querySelectorAll('th'), (th) => th.textContent?.trim()).join(),
      );
    expect(headings()).toEqual(['Place,Dates,Length']);
    expect(app.rows()).toEqual(AC1_ROWS);

    app.select(ALERT_TAB);
    expect(headings()).toEqual(['Place,Dates,Length']);
    expect(app.rows()).toEqual(AC2_ROWS);

    app.select(FREE_TAB);
    expect(app.rows()).toEqual(AC1_ROWS);

    const ownHeadings: Record<string, string[]> = {
      'Worst day by total alert time': ['Place,Date,Total alert time'],
      'Day with the longest single alert': ['Place,Date,Longest alert'],
      'Longest alert-free period': ['Place,Start,End,Length'],
      'Days of the week by alert probability': ['Place,Day of the week,Probability'],
      'Days of the week by average total alert time': [
        'Place,Day of the week,Average total alert time',
      ],
      'Average alert duration by year': ['Year,Average duration,Change from previous year'],
    };
    for (const label of OTHER_TABS) {
      app.select(label);
      expect(headings()).toEqual(ownHeadings[label] ?? []);
    }

    app.select(ALERT_TAB);
    expect(app.rows()).toEqual(AC2_ROWS);
  });

  describe.each([FREE_TAB, ALERT_TAB])('on the tab "%s"', (tab) => {
    const rowsOfExample = tab === FREE_TAB ? AC1_ROWS : AC2_ROWS;

    it('US-005-AC6: shows no list while the history is loading', () => {
      const app = open(tab);

      expect(app.page.querySelector('mat-progress-spinner')).not.toBeNull();
      expect(app.page.querySelector('table')).toBeNull();
    });

    // Opens the app on this tab and lets the first request fail.
    const failed = () => {
      const app = open(tab);
      app.request().error(new ProgressEvent('error'));
      app.update();
      return app;
    };

    it('US-005-AC6: shows no list after loading failed', () => {
      const app = failed();

      expect(app.page.querySelector('[role="alert"]')).not.toBeNull();
      expect(app.page.querySelector('table')).toBeNull();
    });

    it('US-005-AC6: shows no list during a retry, and shows it after success', () => {
      const app = failed();

      app.page.querySelector('button')!.click();
      app.update();
      expect(app.page.querySelector('mat-progress-spinner')).not.toBeNull();
      expect(app.page.querySelector('table')).toBeNull();

      app.answer(records(EXAMPLE));
      expect(app.rows()).toEqual(rowsOfExample);
    });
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

    // The alert-free streak between the last two of these days with an alert, loaded then.
    const freeStreak = (loaded: string, ...days: string[]) => {
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);
      vi.setSystemTime(new Date(loaded));
      return rowsFor(
        FREE_TAB,
        days.map((day): Alert => [`${day} 10:00`, `${day} 11:00`]),
      );
    };

    it('US-005-AC1: counts the dates of a streak over 31 March, a day of 23 hours', () => {
      expect(freeStreak('2024-04-04T09:00:00Z', '2024-03-27', '2024-03-28', '2024-04-03')).toEqual([
        ['1', '29 March 2024 – 2 April 2024', '5 days'],
      ]);
    });

    it('US-005-AC1: counts the dates of a streak over 27 October, a day of 25 hours', () => {
      expect(freeStreak('2024-10-31T10:00:00Z', '2024-10-23', '2024-10-24', '2024-10-30')).toEqual([
        ['1', '25 October 2024 – 29 October 2024', '5 days'],
      ]);
    });

    it('US-005-AC1: counts the dates of a streak over a new year and 29 February', () => {
      expect(freeStreak('2024-03-03T10:00:00Z', '2023-12-29', '2023-12-30', '2024-03-02')).toEqual([
        ['1', '31 December 2023 – 1 March 2024', '62 days'],
      ]);
    });
  });
});
