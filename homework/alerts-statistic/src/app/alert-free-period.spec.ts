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

// The example is loaded on 20 March 2024 at 12:00 in Kyiv.
const LOADED = '2024-03-20T10:00:00Z';

const TAB = 'Longest alert-free period';

// Two alerts with less than a day between them.
const TWO: Alert[] = [
  ['2024-03-01 08:00', '2024-03-01 09:00'],
  ['2024-03-01 15:30', '2024-03-01 16:30'],
];
const BETWEEN_TWO = [['1', '1 March 2024, 09:00', '1 March 2024, 15:30', '6 h 30 min']];

// The table of the example of the story.
const EXAMPLE: Alert[] = [
  ['2024-03-01 08:00', '2024-03-01 09:00'],
  ['2024-03-03 09:00', '2024-03-03 10:00'],
  ['2024-03-03 22:00', '2024-03-04 01:30'],
  ['2024-03-08 06:00', '2024-03-08 06:20'],
  ['2024-03-10 06:20', '2024-03-10 07:00'],
  ['2024-03-13 08:15', '2024-03-13 09:00'],
  ['2024-03-14 09:00', '2024-03-14 10:00'],
];

// The rows of the example, written out from US-006-AC1.
const AC1_ROWS = [
  ['1', '4 March 2024, 01:30', '8 March 2024, 06:00', '4 d 4 h 30 min'],
  ['2', '10 March 2024, 07:00', '13 March 2024, 08:15', '3 d 1 h 15 min'],
  ['3', '8 March 2024, 06:20', '10 March 2024, 06:20', '2 d 0 h 0 min'],
];
const HEADINGS = ['Place', 'Start', 'End', 'Length'];

// The other labels of US-001, written out so that the app cannot decide what is checked.
const OTHER_TABS = [
  'Longest alert-free streak',
  'Longest streak with alerts',
  'Days of the week by alert probability',
  'Days of the week by average total alert time',
  'Average alert duration by year',
  'Compare a date with yearly averages',
  'Statistics for a date',
  'Worst day by total alert time',
  'Day with the longest single alert',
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

// The rows of the table of this tab after these records were loaded.
function rowsOf(items: ReturnType<typeof record>[]) {
  const app = open(TAB);
  app.answer(items);
  return app.rows();
}

const rowsFor = (alerts: Alert[]) => rowsOf(records(alerts));

describe('App longest alert-free periods', () => {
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

  it('US-006-AC3: lists nothing before the first alert, when there is room for it', () => {
    expect(rowsOf([record('2024-02-20 10:00', 0), ...records(TWO)])).toEqual(BETWEEN_TWO);
  });

  it('US-006-AC1: lists nothing after the last alert, when there is room for it', () => {
    expect(rowsFor(TWO)).toEqual(BETWEEN_TWO);
  });

  it('US-006-AC2: ends the period before an alert that has not ended, and lists nothing after its start', () => {
    expect(rowsFor([TWO[0], ['2024-03-01 15:30']])).toEqual(BETWEEN_TWO);
  });

  it('US-006-AC1: lists for the example exactly the three periods of the story, with their headings', () => {
    const app = open(TAB);
    app.answer(records(EXAMPLE));

    expect(app.headings()).toEqual(HEADINGS);
    expect(app.rows()).toEqual(AC1_ROWS);
  });

  it('US-006-AC2: lists first the period that an alert without an end has ended', () => {
    expect(rowsFor([...EXAMPLE, ['2024-03-20 11:00']])).toEqual([
      ['1', '14 March 2024, 10:00', '20 March 2024, 11:00', '6 d 1 h 0 min'],
      ['2', '4 March 2024, 01:30', '8 March 2024, 06:00', '4 d 4 h 30 min'],
      ['3', '10 March 2024, 07:00', '13 March 2024, 08:15', '3 d 1 h 15 min'],
    ]);
  });

  it('US-006-AC3: keeps the list of the example with an end record without a start record', () => {
    expect(rowsOf([record('2024-02-20 10:00', 0), ...records(EXAMPLE)])).toEqual(AC1_ROWS);
  });

  it('US-006-AC3: takes no extra end record and no second start record as a limit of a period', () => {
    expect(
      rowsOf([...records(TWO), record('2024-03-01 12:00', 0), record('2024-03-01 16:00', 1)]),
    ).toEqual(BETWEEN_TWO);
  });

  it('US-006-AC1: of four periods of the same length, lists the latest three, the latest first', () => {
    const alerts = ['01', '02', '03', '04', '05'].map((day): Alert => [
      `2024-03-${day} 10:00`,
      `2024-03-${day} 11:00`,
    ]);

    expect(rowsFor(alerts)).toEqual([
      ['1', '4 March 2024, 11:00', '5 March 2024, 10:00', '23 h 0 min'],
      ['2', '3 March 2024, 11:00', '4 March 2024, 10:00', '23 h 0 min'],
      ['3', '2 March 2024, 11:00', '3 March 2024, 10:00', '23 h 0 min'],
    ]);
  });

  it('US-006-AC1: orders lengths that are written alike by their real length', () => {
    // 2 h 0 min 20 s, and later 2 h 0 min 10 s.
    expect(
      rowsFor([
        ['2024-03-01 08:00', '2024-03-01 09:00'],
        ['2024-03-01 11:00:20', '2024-03-01 12:00'],
        ['2024-03-01 14:00:10', '2024-03-01 15:00'],
      ]),
    ).toEqual([
      ['1', '1 March 2024, 09:00', '1 March 2024, 11:00', '2 h 0 min'],
      ['2', '1 March 2024, 12:00', '1 March 2024, 14:00', '2 h 0 min'],
    ]);
  });

  it('US-006-AC1: rounds a length to minutes, half up, before it chooses hours and days', () => {
    // 59 min 30 s, 23 h 59 min 29 s and 23 h 59 min 30 s.
    expect(
      rowsFor([
        ['2024-03-01 09:00', '2024-03-01 10:00'],
        ['2024-03-01 10:59:30', '2024-03-01 11:00'],
        ['2024-03-02 10:59:29', '2024-03-02 11:00'],
        ['2024-03-03 10:59:30', '2024-03-03 12:00'],
      ]),
    ).toEqual([
      ['1', '2 March 2024, 11:00', '3 March 2024, 10:59', '1 d 0 h 0 min'],
      ['2', '1 March 2024, 11:00', '2 March 2024, 10:59', '23 h 59 min'],
      ['3', '1 March 2024, 10:00', '1 March 2024, 10:59', '1 h 0 min'],
    ]);
  });

  it('US-006-AC1: writes a length under an hour in minutes, and a time without its seconds', () => {
    // 44 min 29 s, and later 44 min 30 s.
    expect(
      rowsFor([
        ['2024-03-01 08:00', '2024-03-01 09:05:59'],
        ['2024-03-01 09:50:28', '2024-03-01 10:00'],
        ['2024-03-01 10:44:30', '2024-03-01 11:00'],
      ]),
    ).toEqual([
      ['1', '1 March 2024, 10:00', '1 March 2024, 10:44', '45 min'],
      ['2', '1 March 2024, 09:05', '1 March 2024, 09:50', '44 min'],
    ]);
  });

  it('US-006-AC1: shows the table on its own tab only, and the other tables stay on theirs', () => {
    const app = open(TAB);
    app.answer(records(EXAMPLE));
    const tables = () =>
      Array.from(app.page.querySelectorAll('table'), (table) =>
        Array.from(table.querySelectorAll('th'), (th) => th.textContent?.trim()).join(),
      );
    expect(tables()).toEqual([HEADINGS.join()]);
    expect(app.rows()).toEqual(AC1_ROWS);

    const ownHeadings: Record<string, string[]> = {
      'Worst day by total alert time': ['Place,Date,Total alert time'],
      'Day with the longest single alert': ['Place,Date,Longest alert'],
      'Longest alert-free streak': ['Place,Dates,Length'],
      'Longest streak with alerts': ['Place,Dates,Length'],
      'Days of the week by alert probability': ['Place,Day of the week,Probability'],
      'Days of the week by average total alert time': [
        'Place,Day of the week,Average total alert time',
      ],
      'Average alert duration by year': ['Year,Average duration,Change from previous year'],
    };
    for (const label of OTHER_TABS) {
      app.select(label);
      expect(tables()).toEqual(ownHeadings[label] ?? []);
    }

    app.select(TAB);
    expect(app.rows()).toEqual(AC1_ROWS);
  });

  it('US-006-AC5: shows no list while the history is loading', () => {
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

  it('US-006-AC5: shows no list after loading failed', () => {
    const app = failed();

    expect(app.page.querySelector('[role="alert"]')).not.toBeNull();
    expect(app.page.querySelector('table')).toBeNull();
  });

  it('US-006-AC5: shows no list during a retry, and shows it after success', () => {
    const app = failed();

    app.page.querySelector('button')!.click();
    app.update();
    expect(app.page.querySelector('mat-progress-spinner')).not.toBeNull();
    expect(app.page.querySelector('table')).toBeNull();

    app.answer(records(EXAMPLE));
    expect(app.rows()).toEqual(AC1_ROWS);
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

    it('US-006-AC4: measures the time that really passed when the clocks go forward', () => {
      vi.setSystemTime(new Date('2024-04-05T09:00:00Z'));

      expect(
        rowsFor([
          ['2024-03-30 11:00', '2024-03-30 12:00'],
          ['2024-03-31 12:00', '2024-03-31 13:00'],
        ]),
      ).toEqual([['1', '30 March 2024, 12:00', '31 March 2024, 12:00', '23 h 0 min']]);
    });

    it('US-006-AC4: measures the time that really passed when the clocks go back', () => {
      vi.setSystemTime(new Date('2024-11-05T09:00:00Z'));

      expect(
        rowsFor([
          ['2024-10-26 11:00', '2024-10-26 12:00'],
          ['2024-10-27 12:00', '2024-10-27 13:00'],
        ]),
      ).toEqual([['1', '26 October 2024, 12:00', '27 October 2024, 12:00', '1 d 1 h 0 min']]);
    });
  });
});
