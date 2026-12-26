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

// The example of the story: the complete days are Monday 5 to Sunday 18 February 2024.
const EXAMPLE: Alert[] = [
  ['2024-02-04 10:00', '2024-02-04 11:00'],
  ['2024-02-05 10:00', '2024-02-05 11:00'],
  ['2024-02-07 23:00', '2024-02-08 02:00'],
  ['2024-02-12 10:00', '2024-02-12 12:00'],
  ['2024-02-17 06:00', '2024-02-17 06:45'],
  ['2024-02-19 08:00', '2024-02-19 09:00'],
];

// The example is loaded on 19 February 2024 at 12:00 in Kyiv.
const LOADED = '2024-02-19T10:00:00Z';

// US-007-AC5: with an alert that has not ended, and without the alert of 19 February.
const UNFINISHED: Alert[] = [...EXAMPLE.slice(0, -1), ['2024-02-18 22:00']];

// US-007-AC6: the first alert ends on the first complete day.
const OVER_MIDNIGHT: Alert[] = [['2024-02-04 10:00', '2024-02-05 01:00'], ...EXAMPLE.slice(1)];

const PROBABILITY_TAB = 'Days of the week by alert probability';
const PROBABILITY_HEADINGS = ['Place', 'Day of the week', 'Probability'];

// The rows of the example, written out from US-007-AC1.
const AC1_ROWS = [
  ['1', 'Monday', '100.0%'],
  ['2', 'Wednesday', '50.0%'],
  ['3', 'Thursday', '50.0%'],
  ['4', 'Saturday', '50.0%'],
  ['5', 'Tuesday', '0.0%'],
  ['6', 'Friday', '0.0%'],
  ['7', 'Sunday', '0.0%'],
];

const AVERAGE_TAB = 'Days of the week by average total alert time';
const AVERAGE_HEADINGS = ['Place', 'Day of the week', 'Average total alert time'];

// The rows of the example, written out from US-007-AC2.
const AC2_ROWS = [
  ['1', 'Monday', '1 h 30 min'],
  ['2', 'Thursday', '1 h 0 min'],
  ['3', 'Wednesday', '30 min'],
  ['4', 'Saturday', '23 min'],
  ['5', 'Tuesday', '0 min'],
  ['6', 'Friday', '0 min'],
  ['7', 'Sunday', '0 min'],
];

// The other labels of US-001 except the two of this story, written out so that the app cannot
// decide what is checked.
const OTHER_TABS = [
  'Worst day by total alert time',
  'Day with the longest single alert',
  'Longest alert-free streak',
  'Longest alert-free period',
  'Longest streak with alerts',
  'Average alert duration by year',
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
function rowsFor(tab: string, alerts: Alert[], loaded = LOADED) {
  vi.setSystemTime(new Date(loaded));
  const app = open(tab);
  app.answer(records(alerts));
  return app.rows();
}

describe('App days of the week', () => {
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

  it('US-007-AC1: lists for the example all seven days by their probability, with the headings', () => {
    const app = open(PROBABILITY_TAB);
    app.answer(records(EXAMPLE));

    expect(app.headings()).toEqual(PROBABILITY_HEADINGS);
    expect(app.rows()).toEqual(AC1_ROWS);
  });

  it('US-007-AC1: does not count the day of loading, when it has no alert', () => {
    expect(rowsFor(PROBABILITY_TAB, EXAMPLE.slice(0, -1))).toEqual(AC1_ROWS);
  });

  it('US-007-AC1: orders probabilities that are written alike by their real value', () => {
    // The complete days run from Monday 1 January to Monday 14 October 2024: 42 Mondays and
    // 41 of every other day.
    expect(
      rowsFor(
        PROBABILITY_TAB,
        [
          ['2023-12-31 10:00', '2023-12-31 11:00'],
          ['2024-01-08 10:00', '2024-01-08 11:00'],
          ['2024-01-09 10:00', '2024-01-09 11:00'],
        ],
        '2024-10-15T09:00:00Z',
      ),
    ).toEqual([
      ['1', 'Tuesday', '2.4%'],
      ['2', 'Monday', '2.4%'],
      ['3', 'Wednesday', '0.0%'],
      ['4', 'Thursday', '0.0%'],
      ['5', 'Friday', '0.0%'],
      ['6', 'Saturday', '0.0%'],
      ['7', 'Sunday', '0.0%'],
    ]);
  });

  it('US-007-AC1: gives the day that begins when an alert ends at midnight nothing of it, for the probability', () => {
    expect(
      rowsFor(PROBABILITY_TAB, [
        ['2024-02-04 10:00', '2024-02-04 11:00'],
        ['2024-02-05 22:00', '2024-02-06 00:00'],
      ]),
    ).toEqual([
      ['1', 'Monday', '50.0%'],
      ['2', 'Tuesday', '0.0%'],
      ['3', 'Wednesday', '0.0%'],
      ['4', 'Thursday', '0.0%'],
      ['5', 'Friday', '0.0%'],
      ['6', 'Saturday', '0.0%'],
      ['7', 'Sunday', '0.0%'],
    ]);
  });

  it('US-007-AC1: shows the probability table on its own tab only, and the other tables stay on theirs', () => {
    const app = open(PROBABILITY_TAB);
    app.answer(records(EXAMPLE));
    const tables = () =>
      Array.from(app.page.querySelectorAll('table'), (table) =>
        Array.from(table.querySelectorAll('th'), (th) => th.textContent?.trim()).join(),
      );
    expect(tables()).toEqual([PROBABILITY_HEADINGS.join()]);
    expect(app.rows()).toEqual(AC1_ROWS);

    const ownHeadings: Record<string, string[]> = {
      'Worst day by total alert time': ['Place,Date,Total alert time'],
      'Day with the longest single alert': ['Place,Date,Longest alert'],
      'Longest alert-free streak': ['Place,Dates,Length'],
      'Longest alert-free period': ['Place,Start,End,Length'],
      'Longest streak with alerts': ['Place,Dates,Length'],
      'Average alert duration by year': ['Year,Average duration,Change from previous year'],
    };
    for (const label of OTHER_TABS) {
      app.select(label);
      expect(tables()).toEqual(ownHeadings[label] ?? []);
    }

    app.select(PROBABILITY_TAB);
    expect(app.rows()).toEqual(AC1_ROWS);
  });

  it('US-007-AC3: writes one Monday with an alert of three as 33.3%', () => {
    // The complete days are three weeks, Monday 4 to Sunday 24 March.
    expect(
      rowsFor(
        PROBABILITY_TAB,
        [
          ['2024-03-03 10:00', '2024-03-03 11:00'],
          ['2024-03-04 10:00', '2024-03-04 11:00'],
        ],
        '2024-03-25T10:00:00Z',
      ),
    ).toEqual([
      ['1', 'Monday', '33.3%'],
      ['2', 'Tuesday', '0.0%'],
      ['3', 'Wednesday', '0.0%'],
      ['4', 'Thursday', '0.0%'],
      ['5', 'Friday', '0.0%'],
      ['6', 'Saturday', '0.0%'],
      ['7', 'Sunday', '0.0%'],
    ]);
  });

  it('US-007-AC3: rounds half of a tenth of a percent up', () => {
    // 16 weeks, Monday 1 January to Sunday 21 April: one Monday of 16 is 6.25%.
    expect(
      rowsFor(
        PROBABILITY_TAB,
        [
          ['2023-12-31 10:00', '2023-12-31 11:00'],
          ['2024-01-08 10:00', '2024-01-08 11:00'],
        ],
        '2024-04-22T09:00:00Z',
      )[0],
    ).toEqual(['1', 'Monday', '6.3%']);
  });

  it('US-007-AC3: rounds an exact half up, also when a division first would lose it', () => {
    // 400 weeks from Monday 1 January 2024, with an alert on 201 of their Mondays: 50.25%.
    const day = (count: number) =>
      new Date(Date.UTC(2024, 0, 1 + count)).toISOString().slice(0, 10);
    const alerts = Array.from({ length: 201 }, (_, week): Alert => [
      `${day(7 * week)} 10:00`,
      `${day(7 * week)} 11:00`,
    ]);

    expect(
      rowsFor(
        PROBABILITY_TAB,
        [['2023-12-31 10:00', '2023-12-31 11:00'], ...alerts],
        `${day(7 * 400)}T09:00:00Z`,
      )[0],
    ).toEqual(['1', 'Monday', '50.3%']);
  });

  it('US-007-AC4: counts two alerts on one day as one day with an alert', () => {
    // Two weeks, Monday 4 to Sunday 17 March.
    expect(
      rowsFor(
        PROBABILITY_TAB,
        [
          ['2024-03-03 10:00', '2024-03-03 11:00'],
          ['2024-03-04 08:00', '2024-03-04 09:00'],
          ['2024-03-04 12:00', '2024-03-04 12:30'],
        ],
        '2024-03-18T10:00:00Z',
      )[0],
    ).toEqual(['1', 'Monday', '50.0%']);
  });

  it('US-007-AC5: keeps the probabilities with an alert that has not ended, without the alert of 19 February', () => {
    expect(rowsFor(PROBABILITY_TAB, UNFINISHED)).toEqual(AC1_ROWS);
  });

  it('US-007-AC6: keeps the probabilities when the first alert ends on the first complete day', () => {
    expect(rowsFor(PROBABILITY_TAB, OVER_MIDNIGHT)).toEqual(AC1_ROWS);
  });

  it('US-007-AC2: lists for the example all seven days by their average, with the headings', () => {
    const app = open(AVERAGE_TAB);
    app.answer(records(EXAMPLE));

    expect(app.headings()).toEqual(AVERAGE_HEADINGS);
    expect(app.rows()).toEqual(AC2_ROWS);
  });

  it('US-007-AC2: orders averages that are written alike by their real value', () => {
    // Two weeks, Monday 4 to Sunday 17 March: 30 min on a Monday, 30 min 10 s on a Tuesday.
    expect(
      rowsFor(
        AVERAGE_TAB,
        [
          ['2024-03-03 10:00', '2024-03-03 11:00'],
          ['2024-03-04 08:00', '2024-03-04 09:00'],
          ['2024-03-05 08:00', '2024-03-05 09:00:20'],
        ],
        '2024-03-18T10:00:00Z',
      ),
    ).toEqual([
      ['1', 'Tuesday', '30 min'],
      ['2', 'Monday', '30 min'],
      ['3', 'Wednesday', '0 min'],
      ['4', 'Thursday', '0 min'],
      ['5', 'Friday', '0 min'],
      ['6', 'Saturday', '0 min'],
      ['7', 'Sunday', '0 min'],
    ]);
  });

  it('US-007-AC1: shows each of the two tables on its own tab, with its own rows and heading', () => {
    const app = open(PROBABILITY_TAB);
    app.answer(records(EXAMPLE));
    expect(app.page.querySelectorAll('table').length).toBe(1);
    expect(app.headings()).toEqual(PROBABILITY_HEADINGS);
    expect(app.rows()).toEqual(AC1_ROWS);

    app.select(AVERAGE_TAB);
    expect(app.page.querySelectorAll('table').length).toBe(1);
    expect(app.headings()).toEqual(AVERAGE_HEADINGS);
    expect(app.rows()).toEqual(AC2_ROWS);

    app.select(PROBABILITY_TAB);
    expect(app.headings()).toEqual(PROBABILITY_HEADINGS);
    expect(app.rows()).toEqual(AC1_ROWS);

    for (const label of OTHER_TABS) {
      app.select(label);
      expect(app.headings()).not.toContain('Day of the week');
    }
  });

  it('US-007-AC4: adds both alerts of one day to the total alert time', () => {
    // Two weeks, Monday 4 to Sunday 17 March.
    expect(
      rowsFor(
        AVERAGE_TAB,
        [
          ['2024-03-03 10:00', '2024-03-03 11:00'],
          ['2024-03-04 08:00', '2024-03-04 09:00'],
          ['2024-03-04 12:00', '2024-03-04 12:30'],
        ],
        '2024-03-18T10:00:00Z',
      )[0],
    ).toEqual(['1', 'Monday', '45 min']);
  });

  it('US-007-AC5: keeps the averages with an alert that has not ended, without the alert of 19 February', () => {
    expect(rowsFor(AVERAGE_TAB, UNFINISHED)).toEqual(AC2_ROWS);
  });

  it('US-007-AC6: adds the part of an alert from the day of the earliest record to Monday', () => {
    expect(rowsFor(AVERAGE_TAB, OVER_MIDNIGHT)).toEqual([
      ['1', 'Monday', '2 h 0 min'],
      ...AC2_ROWS.slice(1),
    ]);
  });

  describe.each([PROBABILITY_TAB, AVERAGE_TAB])('on the tab "%s"', (tab) => {
    const rowsOfExample = tab === PROBABILITY_TAB ? AC1_ROWS : AC2_ROWS;

    it('US-007-AC7: shows no list while the history is loading', () => {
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

    it('US-007-AC7: shows no list after loading failed', () => {
      const app = failed();

      expect(app.page.querySelector('[role="alert"]')).not.toBeNull();
      expect(app.page.querySelector('table')).toBeNull();
    });

    it('US-007-AC7: shows no list during a retry, and shows it after success', () => {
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
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    // One complete week, Saturday 30 March to Friday 5 April: Sunday has 23 hours.
    const forward = (tab: string) =>
      rowsFor(
        tab,
        [
          ['2024-03-29 10:00', '2024-03-29 11:00'],
          ['2024-03-30 22:00', '2024-04-01 02:00'],
        ],
        '2024-04-06T09:00:00Z',
      );

    // One complete week, Saturday 26 October to Friday 1 November: Sunday has 25 hours.
    const back = (tab: string) =>
      rowsFor(
        tab,
        [
          ['2024-10-25 10:00', '2024-10-25 11:00'],
          ['2024-10-26 22:00', '2024-10-28 02:00'],
        ],
        '2024-11-02T10:00:00Z',
      );

    const THREE_DAYS = [
      ['1', 'Monday', '100.0%'],
      ['2', 'Saturday', '100.0%'],
      ['3', 'Sunday', '100.0%'],
      ['4', 'Tuesday', '0.0%'],
      ['5', 'Wednesday', '0.0%'],
      ['6', 'Thursday', '0.0%'],
      ['7', 'Friday', '0.0%'],
    ];

    it('US-007-AC1: shows the right days of the week around the change to summer time', () => {
      expect(forward(PROBABILITY_TAB)).toEqual(THREE_DAYS);
    });

    it('US-007-AC1: shows the right days of the week around the change to winter time', () => {
      expect(back(PROBABILITY_TAB)).toEqual(THREE_DAYS);
    });

    it('US-007-AC2: gives a Sunday of 23 hours of alert 23 h 0 min', () => {
      expect(forward(AVERAGE_TAB)).toEqual([
        ['1', 'Sunday', '23 h 0 min'],
        ['2', 'Monday', '2 h 0 min'],
        ['3', 'Saturday', '2 h 0 min'],
        ['4', 'Tuesday', '0 min'],
        ['5', 'Wednesday', '0 min'],
        ['6', 'Thursday', '0 min'],
        ['7', 'Friday', '0 min'],
      ]);
    });

    it('US-007-AC2: gives a Sunday of 25 hours of alert 25 h 0 min', () => {
      expect(back(AVERAGE_TAB)).toEqual([
        ['1', 'Sunday', '25 h 0 min'],
        ['2', 'Monday', '2 h 0 min'],
        ['3', 'Saturday', '2 h 0 min'],
        ['4', 'Tuesday', '0 min'],
        ['5', 'Wednesday', '0 min'],
        ['6', 'Thursday', '0 min'],
        ['7', 'Friday', '0 min'],
      ]);
    });
  });
});
