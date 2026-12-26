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
  ['2024-05-02 10:00', '2024-05-02 13:00'],
  ['2024-05-02 20:00', '2024-05-02 21:30'],
  ['2024-05-05 22:00', '2024-05-06 03:00'],
  ['2024-05-09 10:00', '2024-05-09 13:00'],
  ['2024-05-12 10:00', '2024-05-12 12:30'],
  ['2024-05-20 06:00', '2024-05-20 11:00'],
];

// The example is loaded on 20 May 2024 at 12:00 in Kyiv.
const LOADED = '2024-05-20T09:00:00Z';

// The rows of the example, written out from US-003-AC1.
const AC1_ROWS = [
  ['1', '2 May 2024', '4 h 30 min'],
  ['2', '9 May 2024', '3 h 0 min'],
  ['3', '6 May 2024', '3 h 0 min'],
];

// The example without the alerts that started on these days.
const without = (...days: string[]) =>
  EXAMPLE.filter(([start]) => !days.some((day) => start.startsWith(day)));

// The labels of US-001 except this question's, written out so that the app cannot decide what
// is checked.
const OTHER_TABS = [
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

const setClock = (instant: string) => vi.setSystemTime(new Date(instant));

// An open request keeps `whenStable()` waiting, so these tests update the page by hand.
function open() {
  const fixture = TestBed.createComponent(App);
  fixture.detectChanges();
  const page = fixture.nativeElement as HTMLElement;
  const http = TestBed.inject(HttpTestingController);
  const update = () => fixture.detectChanges();
  const request = () => http.expectOne('/api/air-alert/history');
  const texts = (elements: Iterable<Element>) =>
    Array.from(elements, (element) => element.textContent?.trim());

  return {
    page,
    request,
    update,
    answer(items: ReturnType<typeof record>[]) {
      request().flush({ items });
      update();
    },
    select(label: string) {
      const tabs = Array.from(page.querySelectorAll<HTMLElement>('[role="option"]'));
      tabs.find((tab) => tab.textContent?.trim() === label)!.click();
      update();
    },
    // The table has to be under the heading of the result area.
    table: () => page.querySelector('main h1 ~ * table'),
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

describe('App worst day by total alert time', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    setClock(LOADED);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('US-003-AC3: without the alerts of 5 and 12 May, lists only 2 May and 9 May', () => {
    const alerts = EXAMPLE.filter(
      ([start]) => !start.startsWith('2024-05-05') && !start.startsWith('2024-05-12'),
    );

    expect(rowsFor(records(alerts))).toEqual([
      ['1', '2 May 2024', '4 h 30 min'],
      ['2', '9 May 2024', '3 h 0 min'],
    ]);
  });

  it('US-003-AC1: counts the day of the first alert when an end record without an alert is from an earlier day', () => {
    const items = [
      record('2024-04-28 07:00', 0),
      ...records([
        ['2024-04-29 08:00', '2024-04-29 20:00'],
        ['2024-05-02 10:00', '2024-05-02 13:00'],
      ]),
    ];

    expect(rowsFor(items)).toEqual([
      ['1', '29 April 2024', '12 h 0 min'],
      ['2', '2 May 2024', '3 h 0 min'],
    ]);
  });

  it('US-003-AC1: takes the time of loading from the arrival of the answer, not from the request', () => {
    // Asked for on 19 May at 23:59 in Kyiv, answered on 20 May at 00:01.
    setClock('2024-05-19T20:59:00Z');
    const app = open();
    setClock('2024-05-19T21:01:00Z');
    app.answer(
      records([
        ['2024-05-17 10:00', '2024-05-17 11:00'],
        ['2024-05-19 10:00', '2024-05-19 11:00'],
      ]),
    );

    expect(app.rows()).toEqual([['1', '19 May 2024', '1 h 0 min']]);
  });

  it('US-003-AC1: takes the time of loading when the answer arrives, before its records are read', () => {
    // The answer arrives in the last millisecond of 19 May in Kyiv.
    setClock('2024-05-19T20:59:59.999Z');
    const items = records([
      ['2024-05-17 10:00', '2024-05-17 11:00'],
      ['2024-05-18 10:00', '2024-05-18 12:00'],
      ['2024-05-19 10:00', '2024-05-19 11:00'],
    ]);
    // Midnight passes while the records are read.
    let read = false;
    Object.defineProperty(items[0], 'created_at', {
      get: () => {
        read = true;
        setClock('2024-05-19T21:00:00Z');
        return '2024-05-17 10:00:00';
      },
    });

    const rows = rowsFor(items);

    expect(read).toBe(true);
    expect(rows).toEqual([['1', '18 May 2024', '2 h 0 min']]);
  });

  it('US-003-AC1: lists for the example exactly the three rows of the story, with their headings', () => {
    const app = open();
    app.answer(records(EXAMPLE));

    expect(app.headings()).toEqual(['Place', 'Date', 'Total alert time']);
    expect(app.rows()).toEqual(AC1_ROWS);
  });

  it('US-003-AC2: with an alert on 14 May, lists 2, 14 and 9 May, and not 6 May with the same total', () => {
    const alerts: Alert[] = [...EXAMPLE, ['2024-05-14 10:00', '2024-05-14 13:00']];

    expect(rowsFor(records(alerts))).toEqual([
      ['1', '2 May 2024', '4 h 30 min'],
      ['2', '14 May 2024', '3 h 0 min'],
      ['3', '9 May 2024', '3 h 0 min'],
    ]);
  });

  it('US-003-AC4: gives 30 April its 5 hours of an alert that began before the first complete day', () => {
    const alerts: Alert[] = [['2024-04-29 08:00', '2024-04-30 05:00'], ...EXAMPLE.slice(1)];

    expect(rowsFor(records(alerts))[0]).toEqual(['1', '30 April 2024', '5 h 0 min']);
  });

  it('US-003-AC5: does not count an alert that has not ended, and keeps the rows of the example', () => {
    const alerts: Alert[] = [...without('2024-05-20'), ['2024-05-19 22:00']];

    expect(rowsFor(records(alerts))).toEqual(AC1_ROWS);
  });

  it('US-003-AC5: does not count an unfinished alert that would win if it ran until midnight', () => {
    // From 19 May 18:00 to midnight are 6 hours, more than any day of the example.
    const alerts: Alert[] = [...without('2024-05-20'), ['2024-05-19 18:00']];

    expect(rowsFor(records(alerts))).toEqual(AC1_ROWS);
  });

  it('US-003-AC5: gives 19 May its part of an alert that ran into the day of loading and has ended', () => {
    const alerts: Alert[] = [
      ['2024-05-17 10:00', '2024-05-17 11:00'],
      ['2024-05-19 23:00', '2024-05-20 01:00'],
    ];

    expect(rowsFor(records(alerts))).toEqual([['1', '19 May 2024', '1 h 0 min']]);
  });

  it('US-003-AC4: gives nothing to the day that begins when an alert ends at 00:00', () => {
    const alerts: Alert[] = [
      ['2024-04-29 08:00', '2024-04-29 09:00'],
      ['2024-05-02 22:00', '2024-05-03 00:00'],
    ];

    expect(rowsFor(records(alerts))).toEqual([['1', '2 May 2024', '2 h 0 min']]);
  });

  it('US-003-AC3: does not list a day without alert time, on which an alert began and ended at once', () => {
    const alerts: Alert[] = [
      ['2024-04-29 08:00', '2024-04-29 09:00'],
      ['2024-05-02 10:00', '2024-05-02 11:00'],
      ['2024-05-03 10:00', '2024-05-03 10:00'],
    ];

    expect(rowsFor(records(alerts))).toEqual([['1', '2 May 2024', '1 h 0 min']]);
  });

  it('US-003-AC1: orders totals that are written alike by their real length', () => {
    // 60 min 5 s, 60 min 20 s and 60 min 10 s.
    const alerts: Alert[] = [
      ['2024-04-29 08:00', '2024-04-29 09:00'],
      ['2024-05-01 10:00:00', '2024-05-01 11:00:05'],
      ['2024-05-02 10:00:00', '2024-05-02 11:00:20'],
      ['2024-05-03 10:00:00', '2024-05-03 11:00:10'],
    ];

    expect(rowsFor(records(alerts))).toEqual([
      ['1', '2 May 2024', '1 h 0 min'],
      ['2', '3 May 2024', '1 h 0 min'],
      ['3', '1 May 2024', '1 h 0 min'],
    ]);
  });

  it('US-003-AC1: rounds half a minute up, and writes a duration under an hour in minutes only', () => {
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

  it('US-003-AC1: shows the table of this question only on its own tab', () => {
    const app = open();
    app.answer(records(EXAMPLE));
    // Other questions may get tables of their own: this one is known by its headings.
    const tables = () =>
      Array.from(app.page.querySelectorAll('table')).filter(
        (table) =>
          Array.from(table.querySelectorAll('th'), (th) => th.textContent?.trim()).join() ===
          'Place,Date,Total alert time',
      );
    expect(tables()).toHaveLength(1);

    for (const label of OTHER_TABS) {
      app.select(label);
      expect(tables()).toHaveLength(0);
    }
    app.select('Worst day by total alert time');

    expect(tables()).toHaveLength(1);
    expect(app.rows()).toEqual(AC1_ROWS);
  });

  it('US-003-AC1: shows the same rows after midnight, because the history was not loaded again', () => {
    const app = open();
    app.answer(
      records([
        ['2024-04-29 08:00', '2024-04-29 09:00'],
        ['2024-05-02 10:00', '2024-05-02 13:00'],
        ['2024-05-20 06:00', '2024-05-20 11:00'],
      ]),
    );
    const rows = [['1', '2 May 2024', '3 h 0 min']];
    expect(app.rows()).toEqual(rows);

    // A later clock must not make 20 May a complete day.
    setClock('2024-05-21T09:00:00Z');
    app.select('Statistics for a date');
    app.select('Worst day by total alert time');

    expect(app.rows()).toEqual(rows);
  });

  it('US-003-AC6: shows no list while the history is loading', () => {
    const app = open();

    expect(app.page.querySelector('mat-progress-spinner')).not.toBeNull();
    expect(app.page.querySelector('table')).toBeNull();
  });

  // Opens the app and lets the first request fail.
  function failed() {
    const app = open();
    app.request().error(new ProgressEvent('error'));
    app.update();
    return app;
  }

  it('US-003-AC6: shows no list after loading failed', () => {
    const app = failed();

    expect(app.page.querySelector('[role="alert"]')).not.toBeNull();
    expect(app.page.querySelector('table')).toBeNull();
  });

  it('US-003-AC6: shows no list during a retry, and shows it after success', () => {
    const app = failed();

    app.page.querySelector('button')!.click();
    app.update();
    expect(app.page.querySelector('mat-progress-spinner')).not.toBeNull();
    expect(app.page.querySelector('table')).toBeNull();

    app.answer(records(EXAMPLE));
    expect(app.rows()).toEqual(AC1_ROWS);
  });

  // The API lists the newest record first. Only the earliest record decides the first day.
  it.each([
    ['from newest to oldest', records(EXAMPLE).reverse()],
    ['in a mixed order', [7, 2, 11, 0, 13, 4, 1, 9, 6, 3, 12, 5, 10, 8].map((i) => records(EXAMPLE)[i])],
  ])('US-003-AC1: lists the rows of the example from records listed %s', (_order, items) => {
    expect(rowsFor(items)).toEqual(AC1_ROWS);
  });

  it.each([
    ['01', 'January', '02', 'February', '03', 'March'],
    ['04', 'April', '05', 'May', '06', 'June'],
    ['07', 'July', '08', 'August', '09', 'September'],
    ['10', 'October', '11', 'November', '12', 'December'],
  ])(
    'US-003-AC1: names the months %s %s, %s %s and %s %s in the dates',
    (first, firstName, second, secondName, third, thirdName) => {
      const items = [
        record('2022-12-01 08:00', 0),
        ...records([
          [`2023-${first}-10 10:00`, `2023-${first}-10 13:00`],
          [`2023-${second}-10 10:00`, `2023-${second}-10 12:00`],
          [`2023-${third}-10 10:00`, `2023-${third}-10 11:00`],
        ]),
      ];

      expect(rowsFor(items)).toEqual([
        ['1', `10 ${firstName} 2023`, '3 h 0 min'],
        ['2', `10 ${secondName} 2023`, '2 h 0 min'],
        ['3', `10 ${thirdName} 2023`, '1 h 0 min'],
      ]);
    },
  );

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

    const alerts: Alert[] = [
      ['2024-05-17 10:00', '2024-05-17 11:00'],
      ['2024-05-18 10:00', '2024-05-18 12:00'],
      ['2024-05-19 10:00', '2024-05-19 11:00'],
    ];

    it('US-003-AC1: loaded on 19 May at 23:59 in Kyiv, does not count 19 May', () => {
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);
      setClock('2024-05-19T20:59:00Z');

      expect(rowsFor(records(alerts))).toEqual([['1', '18 May 2024', '2 h 0 min']]);
    });

    it('US-003-AC1: loaded on 20 May at 00:00 in Kyiv, counts 19 May', () => {
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);
      setClock('2024-05-19T21:00:00Z');

      expect(rowsFor(records(alerts))).toEqual([
        ['1', '18 May 2024', '2 h 0 min'],
        ['2', '19 May 2024', '1 h 0 min'],
      ]);
    });

    // Times close to midnight: the computer's time zone must not move them to another day.
    it.each(['23:30', '00:30'])(
      'US-003-AC1: counts from the day after an earliest record at %s in Kyiv',
      (time) => {
        expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);
        const items = records([
          [`2024-04-29 ${time}`, `2024-04-29 ${time.slice(0, 2)}:45`],
          ['2024-04-30 10:00', '2024-04-30 11:00'],
        ]);

        expect(rowsFor(items)).toEqual([['1', '30 April 2024', '1 h 0 min']]);
      },
    );

    it('US-003-AC4: splits an alert over three days, and gives the middle day its full length', () => {
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);
      const items = records([
        ['2024-04-29 08:00', '2024-04-29 09:00'],
        ['2024-05-01 22:00', '2024-05-03 02:00'],
      ]);

      expect(rowsFor(items)).toEqual([
        ['1', '2 May 2024', '24 h 0 min'],
        ['2', '3 May 2024', '2 h 0 min'],
        ['3', '1 May 2024', '2 h 0 min'],
      ]);
    });

    it.each([
      ['31 March', 'forward', '2024-03-30', '2024-04-01', '31 March 2024', '23 h 0 min', '1 April 2024', '30 March 2024'],
      ['27 October', 'back', '2024-10-26', '2024-10-28', '27 October 2024', '25 h 0 min', '28 October 2024', '26 October 2024'],
    ])(
      'US-003-AC4: gives %s, when the clocks go %s, its real length',
      (_name, _way, before, after, day, length, second, third) => {
        expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);
        setClock('2024-11-20T09:00:00Z');
        const items = records([
          ['2024-03-01 08:00', '2024-03-01 09:00'],
          [`${before} 22:00`, `${after} 02:00`],
        ]);

        expect(rowsFor(items)).toEqual([
          ['1', day, length],
          ['2', second, '2 h 0 min'],
          ['3', third, '2 h 0 min'],
        ]);
      },
    );
  });
});
