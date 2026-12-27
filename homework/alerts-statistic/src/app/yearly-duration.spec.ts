import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { App } from './app';

/** An alert as Kyiv times, `YYYY-MM-DD HH:mm` or with seconds. No end: it has not ended. */
type Alert = [start: string, end?: string];

const record = (time: string, state: 0 | 1) => ({
  state,
  causes: [],
  created_at: time.length === 16 ? `${time}:00` : time,
});

const records = (alerts: Alert[]) =>
  alerts.flatMap(([start, end]) => [record(start, 1), ...(end ? [record(end, 0)] : [])]);

// The example of the story: the complete days are 11 November 2023 to 28 February 2025.
const EXAMPLE: Alert[] = [
  ['2023-11-10 08:00', '2023-11-10 18:00'],
  ['2023-12-01 10:00', '2023-12-01 11:00'],
  ['2023-12-31 23:00', '2024-01-01 02:00'],
  ['2024-02-05 10:00', '2024-02-05 11:30'],
  ['2024-02-06 10:00', '2024-02-06 10:50'],
  ['2025-01-10 10:00', '2025-01-10 11:17'],
  ['2025-03-01 08:00', '2025-03-01 12:00'],
];

// The example is loaded on 1 March 2025 at 13:00 in Kyiv.
const LOADED = '2025-03-01T11:00:00Z';

// US-008-AC3: with an alert that has not ended, and without the alert of 1 March.
const UNFINISHED: Alert[] = [...EXAMPLE.slice(0, -1), ['2025-02-28 22:00']];

// US-008-AC4: without the two alerts that started in 2024.
const WITHOUT_2024: Alert[] = EXAMPLE.filter(([start]) => !start.startsWith('2024'));

const TAB = 'Average alert duration by year';

// The first two columns of the example, written out from US-008-AC1.
const AC1_YEARS = [
  ['2023 (incomplete)', '2 h 0 min'],
  ['2024', '1 h 10 min'],
  ['2025 (incomplete)', '1 h 17 min'],
];

const HEADINGS = ['Year', 'Average duration', 'Change from previous year'];

// The rows of the example, written out from US-008-AC1 and US-008-AC2.
const AC2_ROWS = [
  ['2023 (incomplete)', '2 h 0 min', '–'],
  ['2024', '1 h 10 min', '-50 min (-41.7%)'],
  ['2025 (incomplete)', '1 h 17 min', '+7 min (+10.0%)'],
];

// An earliest record on the last day of 2022, so that the complete days begin on 1 January 2023.
const BEFORE_2023: Alert = ['2022-12-31 10:00', '2022-12-31 11:00'];

// The other labels of US-001, written out so that the app cannot decide what is checked.
const OTHER_TABS = [
  'Worst day by total alert time',
  'Day with the longest single alert',
  'Longest alert-free streak',
  'Longest alert-free period',
  'Longest streak with alerts',
  'Days of the week by alert probability',
  'Days of the week by average total alert time',
  'Compare a date with yearly averages',
  'Statistics for a date',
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

// The rows of the table of this tab after these alerts were loaded at this time.
function rowsFor(alerts: Alert[], loaded = LOADED) {
  vi.setSystemTime(new Date(loaded));
  const app = open(TAB);
  app.answer(records(alerts));
  return app.rows();
}

// The year and the average of each row.
const yearsFor = (alerts: Alert[], loaded = LOADED) =>
  rowsFor(alerts, loaded).map((row) => row.slice(0, 2));

describe('App average alert duration by year', () => {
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

  it('US-008-AC1: lists for the example exactly the three years with their averages, oldest first', () => {
    expect(yearsFor(EXAMPLE)).toEqual(AC1_YEARS);
  });

  it('US-008-AC1: does not mark a year whose first complete day is 1 January', () => {
    expect(
      yearsFor(
        [
          ['2022-12-31 10:00', '2022-12-31 11:00'],
          ['2023-05-01 10:00', '2023-05-01 11:00'],
        ],
        '2024-01-01T10:00:00Z',
      ),
    ).toEqual([['2023', '1 h 0 min']]);
  });

  it('US-008-AC1: marks a year whose first complete day is after 1 January', () => {
    expect(
      yearsFor(
        [
          ['2023-01-01 10:00', '2023-01-01 11:00'],
          ['2023-05-01 10:00', '2023-05-01 11:00'],
        ],
        '2024-01-01T10:00:00Z',
      ),
    ).toEqual([['2023 (incomplete)', '1 h 0 min']]);
  });

  it('US-008-AC1: marks a year whose last complete day is before 31 December', () => {
    expect(
      yearsFor(
        [
          ['2023-12-31 10:00', '2023-12-31 11:00'],
          ['2024-05-01 10:00', '2024-05-01 11:00'],
        ],
        '2024-12-31T10:00:00Z',
      ),
    ).toEqual([['2024 (incomplete)', '1 h 0 min']]);
  });

  it('US-008-AC1: shows no list without a complete day, also in the middle of a year', () => {
    vi.setSystemTime(new Date('2024-06-15T09:00:00Z'));
    const app = open(TAB);
    app.answer(records([['2024-06-15 10:00', '2024-06-15 11:00']]));

    expect(app.page.querySelector('mat-progress-spinner')).toBeNull();
    expect(app.page.querySelector('table')).toBeNull();
  });

  it('US-008-AC1: lists the year of a history with exactly one complete day, with the alert of that day', () => {
    expect(
      rowsFor(
        [
          ['2024-06-13 10:00', '2024-06-13 11:00'],
          ['2024-06-14 10:00', '2024-06-14 11:00'],
        ],
        '2024-06-15T09:00:00Z',
      ),
    ).toEqual([['2024 (incomplete)', '1 h 0 min', '–']]);
  });

  it('US-008-AC1: counts in full an alert of the last complete day that ends on the day of loading', () => {
    expect(
      yearsFor(
        [
          ['2024-02-01 10:00', '2024-02-01 11:00'],
          ['2024-03-09 23:00', '2024-03-10 01:00'],
        ],
        '2024-03-10T10:00:00Z',
      ),
    ).toEqual([['2024 (incomplete)', '2 h 0 min']]);
  });

  it('US-008-AC1: rounds an average to the nearest minute, half a minute up', () => {
    // 10 min 29 s in 2023, and 10 min 30 s in 2024.
    expect(
      yearsFor(
        [
          ['2022-12-31 10:00', '2022-12-31 11:00'],
          ['2023-05-01 10:00', '2023-05-01 10:10:29'],
          ['2024-05-01 10:00', '2024-05-01 10:10:30'],
        ],
        '2025-01-01T10:00:00Z',
      ),
    ).toEqual([
      ['2023', '10 min'],
      ['2024', '11 min'],
    ]);
  });

  it('US-008-AC3: keeps the years and averages with an alert that has not ended, without the alert of 1 March', () => {
    expect(yearsFor(UNFINISHED)).toEqual(AC1_YEARS);
  });

  it('US-008-AC4: shows "No alerts" for a year without alerts', () => {
    expect(yearsFor(WITHOUT_2024)).toEqual([AC1_YEARS[0], ['2024', 'No alerts'], AC1_YEARS[2]]);
  });

  it('US-008-AC5: lists only 2023 and 2024 when the example is loaded on 1 January 2025', () => {
    const alerts = EXAMPLE.filter(([start]) => !start.startsWith('2025'));

    expect(yearsFor(alerts, '2025-01-01T10:00:00Z')).toEqual(AC1_YEARS.slice(0, 2));
  });

  it('US-008-AC2: lists for the example exactly the three changes, with the headings', () => {
    const app = open(TAB);
    app.answer(records(EXAMPLE));

    expect(app.headings()).toEqual(HEADINGS);
    expect(app.rows()).toEqual(AC2_ROWS);
  });

  it('US-008-AC3: keeps all three columns with an alert that has not ended, without the alert of 1 March', () => {
    expect(rowsFor(UNFINISHED)).toEqual(AC2_ROWS);
  });

  it('US-008-AC4: shows "–" as the change for a year without alerts and for the year after it', () => {
    expect(rowsFor(WITHOUT_2024)).toEqual([
      AC2_ROWS[0],
      ['2024', 'No alerts', '–'],
      ['2025 (incomplete)', '1 h 17 min', '–'],
    ]);
  });

  it('US-008-AC2: calculates the change from the averages before rounding', () => {
    // 1 h 0 min 29 s, and then 1 h 1 min 31 s.
    expect(
      rowsFor(
        [
          BEFORE_2023,
          ['2023-05-01 10:00', '2023-05-01 11:00:29'],
          ['2024-05-01 10:00', '2024-05-01 11:01:31'],
        ],
        '2025-01-01T10:00:00Z',
      ),
    ).toEqual([
      ['2023', '1 h 0 min', '–'],
      ['2024', '1 h 2 min', '+1 min (+1.7%)'],
    ]);
  });

  it('US-008-AC2: rounds half a minute of change away from zero', () => {
    // 1 h, 1 h 0 min 30 s, and 1 h again.
    expect(
      rowsFor(
        [
          BEFORE_2023,
          ['2023-05-01 10:00', '2023-05-01 11:00'],
          ['2024-05-01 10:00', '2024-05-01 11:00:30'],
          ['2025-05-01 10:00', '2025-05-01 11:00'],
        ],
        '2026-01-01T10:00:00Z',
      ),
    ).toEqual([
      ['2023', '1 h 0 min', '–'],
      ['2024', '1 h 1 min', '+1 min (+0.8%)'],
      ['2025', '1 h 0 min', '-1 min (-0.8%)'],
    ]);
  });

  it('US-008-AC2: rounds half of a tenth of a percent of change away from zero', () => {
    // 2000 s, and then 1999 s: a fall of 0.05%.
    expect(
      rowsFor(
        [
          BEFORE_2023,
          ['2023-05-01 10:00', '2023-05-01 10:33:20'],
          ['2024-05-01 10:00', '2024-05-01 10:33:19'],
        ],
        '2025-01-01T10:00:00Z',
      ),
    ).toEqual([
      ['2023', '33 min', '–'],
      ['2024', '33 min', '-0 min (-0.1%)'],
    ]);
  });

  it('US-008-AC2: rounds half a minute of change between means that are no whole numbers', () => {
    // Three alerts with 1802 s in total, and then three with 1532 s: 90 s less on average.
    expect(
      rowsFor(
        [
          BEFORE_2023,
          ['2023-05-01 10:00', '2023-05-01 10:10'],
          ['2023-05-02 10:00', '2023-05-02 10:10:01'],
          ['2023-05-03 10:00', '2023-05-03 10:10:01'],
          ['2024-05-01 10:00', '2024-05-01 10:08:30'],
          ['2024-05-02 10:00', '2024-05-02 10:08:31'],
          ['2024-05-03 10:00', '2024-05-03 10:08:31'],
        ],
        '2025-01-01T10:00:00Z',
      ),
    ).toEqual([
      ['2023', '10 min', '–'],
      ['2024', '9 min', '-2 min (-15.0%)'],
    ]);
  });

  it('US-008-AC2: keeps the sign of a change that rounds to 0', () => {
    // 1 h 10 min 0 s, then 20 s more, then 20 s less again, then 2 s more.
    expect(
      rowsFor(
        [
          BEFORE_2023,
          ['2023-05-01 10:00', '2023-05-01 11:10'],
          ['2024-05-01 10:00', '2024-05-01 11:10:20'],
          ['2025-05-01 10:00', '2025-05-01 11:10'],
          ['2026-05-01 10:00', '2026-05-01 11:10:02'],
        ],
        '2027-01-01T10:00:00Z',
      ),
    ).toEqual([
      ['2023', '1 h 10 min', '–'],
      ['2024', '1 h 10 min', '+0 min (+0.5%)'],
      ['2025', '1 h 10 min', '-0 min (-0.5%)'],
      ['2026', '1 h 10 min', '+0 min (+0.0%)'],
    ]);
  });

  it('US-008-AC2: writes no change between equal averages of different numbers of alerts as "0 min (0.0%)"', () => {
    expect(
      rowsFor(
        [
          BEFORE_2023,
          ['2023-05-01 10:00', '2023-05-01 11:00'],
          ['2024-05-01 10:00', '2024-05-01 10:30'],
          ['2024-05-02 10:00', '2024-05-02 11:30'],
        ],
        '2025-01-01T10:00:00Z',
      ),
    ).toEqual([
      ['2023', '1 h 0 min', '–'],
      ['2024', '1 h 0 min', '0 min (0.0%)'],
    ]);
  });

  it('US-008-AC2: writes a change of an hour or more in hours and minutes', () => {
    expect(
      rowsFor(
        [
          BEFORE_2023,
          ['2023-05-01 10:00', '2023-05-01 10:30'],
          ['2024-05-01 10:00', '2024-05-01 12:00'],
        ],
        '2025-01-01T10:00:00Z',
      ),
    ).toEqual([
      ['2023', '30 min', '–'],
      ['2024', '2 h 0 min', '+1 h 30 min (+300.0%)'],
    ]);
  });

  it('US-008-AC2: shows only the minutes of a change from an average of 0', () => {
    // In 2023 and 2024 the alert ended in the second in which it began.
    expect(
      rowsFor(
        [
          BEFORE_2023,
          ['2023-05-01 10:00', '2023-05-01 10:00'],
          ['2024-05-01 10:00', '2024-05-01 10:00'],
          ['2025-05-01 10:00', '2025-05-01 10:10'],
        ],
        '2026-01-01T10:00:00Z',
      ),
    ).toEqual([
      ['2023', '0 min', '–'],
      ['2024', '0 min', '0 min (0.0%)'],
      ['2025', '10 min', '+10 min'],
    ]);
  });

  it('US-008-AC1: shows the table on its own tab only, and the other tables stay on theirs', () => {
    const app = open(TAB);
    app.answer(records(EXAMPLE));
    const tables = () =>
      Array.from(app.page.querySelectorAll('table'), (table) =>
        Array.from(table.querySelectorAll('th'), (th) => th.textContent?.trim()).join(),
      );
    expect(tables()).toEqual([HEADINGS.join()]);
    expect(app.rows()).toEqual(AC2_ROWS);

    const ownHeadings: Record<string, string[]> = {
      'Worst day by total alert time': ['Place,Date,Total alert time'],
      'Day with the longest single alert': ['Place,Date,Longest alert'],
      'Longest alert-free streak': ['Place,Dates,Length'],
      'Longest alert-free period': ['Place,Start,End,Length'],
      'Longest streak with alerts': ['Place,Dates,Length'],
      'Days of the week by alert probability': ['Place,Day of the week,Probability'],
      'Days of the week by average total alert time': [
        'Place,Day of the week,Average total alert time',
      ],
    };
    for (const label of OTHER_TABS) {
      app.select(label);
      expect(tables()).toEqual(ownHeadings[label] ?? []);
    }

    app.select(TAB);
    expect(app.rows()).toEqual(AC2_ROWS);
  });

  it('US-008-AC6: shows no list while the history is loading', () => {
    const app = open(TAB);

    expect(app.page.querySelector('mat-progress-spinner')).not.toBeNull();
    expect(app.page.querySelector('table')).toBeNull();
  });

  // Opens the app on this tab and lets the first request fail.
  const failed = () => {
    const app = open(TAB);
    app.request().error(new ProgressEvent('error'));
    app.update();
    return app;
  };

  it('US-008-AC6: shows no list after loading failed', () => {
    const app = failed();

    expect(app.page.querySelector('[role="alert"]')).not.toBeNull();
    expect(app.page.querySelector('table')).toBeNull();
  });

  it('US-008-AC6: shows no list during a retry, and shows it after success', () => {
    const app = failed();

    app.page.querySelector('button')!.click();
    app.update();
    expect(app.page.querySelector('mat-progress-spinner')).not.toBeNull();
    expect(app.page.querySelector('table')).toBeNull();

    app.answer(records(EXAMPLE));
    expect(app.rows()).toEqual(AC2_ROWS);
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
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('US-008-AC1: takes the year of an alert from its date in Kyiv', () => {
      expect(
        yearsFor(
          [
            ['2023-06-01 10:00', '2023-06-01 11:00'],
            ['2023-12-31 23:30', '2023-12-31 23:50'],
            ['2024-01-01 00:30', '2024-01-01 01:10'],
          ],
          '2024-02-01T10:00:00Z',
        ),
      ).toEqual([
        ['2023 (incomplete)', '20 min'],
        ['2024 (incomplete)', '40 min'],
      ]);
    });
  });
});
