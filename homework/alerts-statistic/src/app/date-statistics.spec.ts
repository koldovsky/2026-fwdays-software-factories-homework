import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { App } from './app';

/** An alert as Kyiv times, `YYYY-MM-DD HH:mm` or with seconds. No end: it has not ended. */
type Alert = [start: string, end?: string, causes?: string[]];

const record = (time: string, state: 0 | 1, causes: string[] = []) => ({
  state,
  causes,
  created_at: time.length === 16 ? `${time}:00` : time,
});

const records = (alerts: Alert[]) =>
  alerts.flatMap(([start, end, causes]) => [
    record(start, 1, causes),
    ...(end ? [record(end, 0)] : []),
  ]);

// The example of the story: the complete days are 2 to 11 February 2024.
const EXAMPLE: Alert[] = [
  ['2024-02-01 10:00', '2024-02-01 11:00', ['drone']],
  ['2024-02-07 23:00', '2024-02-08 02:00', ['ballistic', 'missile']],
  ['2024-02-08 10:00', '2024-02-08 10:45', ['drone']],
  ['2024-02-08 15:00', '2024-02-08 16:00'],
  ['2024-02-08 23:30', '2024-02-09 00:30', ['massive-drone']],
];

// The example is loaded on 12 February 2024 at 12:00 in Kyiv.
const LOADED = '2024-02-12T10:00:00Z';

const TAB = 'Statistics for a date';

const MESSAGE = 'Choose a date from 2 February 2024 to 11 February 2024.';

const NO_ALERTS = 'No alerts on this date.';

const ALLOWED = Array.from({ length: 10 }, (_, index) => `${index + 2} February 2024`);

// Texts that are not one of the days of the example.
const NOT_A_DAY = ['12 February 2024', '1 February 2024', 'yesterday', '02/08/2024'];

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const HEADINGS = ['Start', 'End', 'Duration', 'Causes'];

// The number of the month of a date written as "3 January 2024", counted from the year 0.
const monthOf = (date: string) => {
  const [, month, year] = date.split(' ');
  return Number(year) * 12 + MONTHS.indexOf(month);
};

// Lets the timers of the calendar run: only the date is faked.
const tick = () => new Promise((done) => setTimeout(done));

// An open request keeps `whenStable()` waiting, so these tests update the page by hand.
function open(tab = TAB) {
  const fixture = TestBed.createComponent(App);
  const page = fixture.nativeElement as HTMLElement;
  const update = () => {
    fixture.detectChanges();
    // The calendar is outside the app's element.
    TestBed.tick();
  };
  update();
  const http = TestBed.inject(HttpTestingController);
  const request = () => http.expectOne('/api/air-alert/history');
  const texts = (elements: Iterable<Element>) =>
    Array.from(elements, (element) => element.textContent?.trim());
  const select = (label: string) => {
    const tabs = Array.from(page.querySelectorAll<HTMLElement>('[role="option"]'));
    tabs.find((option) => option.textContent?.trim() === label)!.click();
    update();
  };
  select(tab);

  const input = () => page.querySelector<HTMLInputElement>('main input');
  const toggle = () => page.querySelector<HTMLButtonElement>('main mat-datepicker-toggle button');
  const field = () => {
    expect(input(), 'the date field').not.toBeNull();
    return input()!;
  };
  const type = (text: string) => {
    field().value = text;
    field().dispatchEvent(new Event('input'));
    update();
  };
  const leave = () => {
    field().dispatchEvent(new Event('blur'));
    update();
  };

  const calendar = () => document.querySelector('mat-calendar');
  const cells = () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('button.mat-calendar-body-cell'));
  // The cell of this date, after going to its month.
  async function cell(date: string) {
    if (!calendar()) {
      expect(toggle(), 'the button of the calendar').not.toBeNull();
      toggle()!.click();
      update();
      await tick();
    }
    const shown = () => monthOf(cells()[0].getAttribute('aria-label')!);
    while (shown() !== monthOf(date)) {
      const way = shown() > monthOf(date) ? 'previous' : 'next';
      const button = document.querySelector<HTMLButtonElement>(`.mat-calendar-${way}-button`)!;
      const before = shown();
      button.click();
      update();
      expect(shown(), `the calendar goes to the ${way} month`).not.toBe(before);
    }
    return cells().find((found) => found.getAttribute('aria-label') === date)!;
  }
  async function click(date: string) {
    (await cell(date)).click();
    update();
    await tick();
    update();
  }

  const dates = () => texts(page.querySelectorAll('main h2'));
  const messages = () => texts(page.querySelectorAll('main mat-error'));
  const figures = () => {
    const values = texts(page.querySelectorAll('main dl dd'));
    return texts(page.querySelectorAll('main dl dt')).map((label, index) => [label, values[index]]);
  };
  const notes = () => texts(page.querySelectorAll('main p'));
  const headings = () => texts(page.querySelectorAll('main table th'));
  const rows = () =>
    Array.from(page.querySelectorAll('main table tbody tr'), (row) =>
      texts(row.querySelectorAll('td')),
    );

  return {
    page,
    request,
    update,
    select,
    input,
    toggle,
    field,
    type,
    leave,
    calendar,
    cell,
    click,
    dates,
    messages,
    figures,
    notes,
    headings,
    rows,
    // All that the tab shows of a date.
    view: () => ({
      dates: dates(),
      figures: figures(),
      headings: headings(),
      rows: rows(),
      notes: notes(),
      messages: messages(),
    }),
    answer(items: ReturnType<typeof record>[]) {
      request().flush({ items });
      update();
    },
  };
}

const NOTHING = { dates: [], figures: [], headings: [], rows: [], notes: [], messages: [] };

// The tab after these alerts were loaded at this time.
function load(alerts: Alert[] = EXAMPLE, loaded = LOADED) {
  vi.setSystemTime(new Date(loaded));
  const app = open();
  app.answer(records(alerts));
  return app;
}

const configure = () =>
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } },
    ],
  });

describe('App statistics for a date', () => {
  beforeEach(() => {
    configure();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(LOADED));
  });

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
    document.querySelectorAll('.cdk-overlay-container').forEach((found) => found.remove());
  });

  // STEP 1
  it('US-010-AC1: shows the date picker and no statistics before a date is picked', () => {
    const app = load();

    expect(app.field().value).toBe('');
    expect(app.page.querySelector('main mat-label')?.textContent?.trim()).toBe('Date');
    expect(app.toggle()).not.toBeNull();
    expect(app.calendar()).toBeNull();
    expect(app.view()).toEqual(NOTHING);
  });

  it('US-010-AC1: shows only the heading without a complete day', () => {
    const app = load([['2024-02-12 10:00', '2024-02-12 11:00']]);

    expect(app.page.querySelector('main h1')?.textContent?.trim()).toBe(TAB);
    expect(app.input()).toBeNull();
    expect(app.toggle()).toBeNull();
    expect(app.view()).toEqual(NOTHING);
  });

  it('US-010-AC2: allows in the calendar every date from 2 to 11 February 2024', async () => {
    const app = load();

    for (const date of ALLOWED) {
      await app.click(date);

      expect(app.calendar()).toBeNull();
      expect(app.field().value).toBe(date);
      expect(app.messages()).toEqual([]);
    }
  });

  it.each(['1 February 2024', '12 February 2024'])(
    'US-010-AC2: does not allow %s in the calendar',
    async (date) => {
      const app = load();
      const found = await app.cell(date);

      expect(found.getAttribute('aria-disabled')).toBe('true');
      await app.click(date);

      expect(app.calendar()).not.toBeNull();
      expect(app.field().value).toBe('');
      expect(app.view()).toEqual(NOTHING);
    },
  );

  it.each(NOT_A_DAY)(
    'US-010-AC3: shows the message and no statistics for "%s" in the empty field',
    (text) => {
      const app = load();

      app.type(text);

      expect(app.view()).toEqual({ ...NOTHING, messages: [MESSAGE] });
    },
  );

  // STEP 2
  // The other labels of US-001, written out so that the app cannot decide what is checked.
  const OTHER_TABS = [
    'Worst day by total alert time',
    'Day with the longest single alert',
    'Longest alert-free streak',
    'Longest alert-free period',
    'Longest streak with alerts',
    'Days of the week by alert probability',
    'Days of the week by average total alert time',
    'Average alert duration by year',
    'Compare a date with yearly averages',
  ];

  // The four figures, written out with their labels.
  const figuresOf = (started: string, total: string, average: string, longest: string) => [
    ['Alerts started', started],
    ['Total alert time', total],
    ['Average alert duration', average],
    ['Longest alert', longest],
  ];

  // All that the tab shows of a date with alerts.
  const statistics = (date: string, figures: string[][], rows: string[][]) => ({
    dates: [date],
    figures,
    headings: HEADINGS,
    rows,
    notes: [],
    messages: [],
  });

  // All that it shows of a date without.
  const without = (date: string) => ({ ...NOTHING, dates: [date], notes: [NO_ALERTS] });

  const FEBRUARY_8 = statistics(
    '8 February 2024',
    figuresOf('3', '4 h 15 min', '55 min', '1 h 0 min'),
    [
      ['7 February 2024, 23:00', '02:00', '3 h 0 min', 'missile, ballistic'],
      ['10:00', '10:45', '45 min', 'drone'],
      ['15:00', '16:00', '1 h 0 min', 'not specified'],
      ['23:30', '9 February 2024, 00:30', '1 h 0 min', 'massive drone'],
    ],
  );
  const FEBRUARY_9 = statistics('9 February 2024', figuresOf('0', '30 min', '–', '–'), [
    ['8 February 2024, 23:30', '00:30', '1 h 0 min', 'massive drone'],
  ]);

  // The tab for this date, after these alerts were loaded at this time.
  function show(date: string, alerts: Alert[] = EXAMPLE, loaded = LOADED) {
    const app = load(alerts, loaded);
    app.type(date);
    return app.view();
  }

  // An earliest record, so that the complete days begin on 2 February 2024.
  const FIRST: Alert = ['2024-02-01 10:00', '2024-02-01 11:00'];
  const on = (date: string, ...alerts: Alert[]) => show(date, [FIRST, ...alerts]);

  it('US-010-AC2: shows the date as a heading for the first and the last complete day', async () => {
    const app = load();

    for (const date of ['2 February 2024', '11 February 2024']) {
      await app.click(date);

      expect(app.view()).toEqual(without(date));
    }
  });

  it.each(NOT_A_DAY)(
    'US-010-AC3: takes the statistics away when "%s" follows an allowed date',
    (text) => {
      const app = load();
      app.type('8 February 2024');
      expect(app.view()).toEqual(FEBRUARY_8);

      app.type(text);

      expect(app.view()).toEqual({ ...NOTHING, messages: [MESSAGE] });
    },
  );

  it('US-010-AC3: gives the statistics of 8 February for "08.02.2024"', () => {
    expect(show('08.02.2024')).toEqual(FEBRUARY_8);
  });

  it('US-010-AC1: shows nothing of a date after the field is emptied', () => {
    const app = load();
    app.type('8 February 2024');
    expect(app.view()).toEqual(FEBRUARY_8);

    app.type('');
    app.leave();

    expect(app.view()).toEqual(NOTHING);
  });

  it('US-010-AC4: shows the figures of 8 February 2024, picked in the calendar', async () => {
    const app = load();

    await app.click('8 February 2024');

    expect(app.dates()).toEqual(['8 February 2024']);
    expect(app.figures()).toEqual(FEBRUARY_8.figures);
  });

  it('US-010-AC5: lists the alerts of 8 February 2024', async () => {
    const app = load();

    await app.click('8 February 2024');

    expect(app.headings()).toEqual(HEADINGS);
    expect(app.rows()).toEqual(FEBRUARY_8.rows);
  });

  it('US-010-AC6: shows the carried-over alert of 9 February 2024', () => {
    expect(show('9 February 2024')).toEqual(FEBRUARY_9);
  });

  it('US-010-AC7: shows that there was no alert on 5 February 2024, and no figures or list', () => {
    const app = load();

    app.type('5 February 2024');

    expect(app.view()).toEqual(without('5 February 2024'));
    expect(app.page.querySelector('main dl')).toBeNull();
    expect(app.page.querySelector('main table')).toBeNull();
  });

  it('US-010-AC8: shows only the results of the new date after another date', async () => {
    const app = load();
    await app.click('8 February 2024');
    expect(app.view()).toEqual(FEBRUARY_8);

    for (const expected of [FEBRUARY_9, without('5 February 2024'), FEBRUARY_8]) {
      await app.click(expected.dates[0]);
      expect(app.view()).toEqual(expected);
    }
  });

  it('US-010-AC9: shows no alerts for a date whose only alert has not ended', () => {
    const alerts: Alert[] = [...EXAMPLE, ['2024-02-11 22:00']];

    const app = load(alerts);

    app.type('11 February 2024');

    expect(app.view()).toEqual(without('11 February 2024'));
    expect(app.page.querySelector('main dl')).toBeNull();
    expect(app.page.querySelector('main table')).toBeNull();
  });

  it('US-010-AC11: shows "misaligned" for another cause, without its name', () => {
    const alerts: Alert[] = [
      ...EXAMPLE.slice(0, 2),
      ['2024-02-08 10:00', '2024-02-08 10:45', ['missile-drone', 'drone']],
      ['2024-02-08 15:00', '2024-02-08 16:00', ['missile-drone']],
      EXAMPLE[4],
    ];
    const app = load(alerts);

    app.type('8 February 2024');

    expect(app.view()).toEqual({
      ...FEBRUARY_8,
      rows: [
        FEBRUARY_8.rows[0],
        ['10:00', '10:45', '45 min', 'drone, misaligned'],
        ['15:00', '16:00', '1 h 0 min', 'misaligned'],
        FEBRUARY_8.rows[3],
      ],
    });
    expect(app.page.textContent).not.toContain('missile-drone');
  });

  it('US-010-AC11: writes "misaligned" once for two other causes', () => {
    const alert: Alert = ['2024-02-08 10:00', '2024-02-08 11:00', ['first-other', 'second-other']];

    expect(on('8 February 2024', alert).rows).toEqual([
      ['10:00', '11:00', '1 h 0 min', 'misaligned'],
    ]);
  });

  it('US-010-AC5: writes the causes in one order, whatever their order in the records', () => {
    const causes = ['missile-drone', 'massive-drone', 'ballistic', 'drone', 'missile'];

    expect(on('8 February 2024', ['2024-02-08 10:00', '2024-02-08 11:00', causes]).rows).toEqual([
      ['10:00', '11:00', '1 h 0 min', 'missile, drone, ballistic, massive drone, misaligned'],
    ]);
  });

  it.each([
    ['newest first', records(EXAMPLE).reverse()],
    ['in a mixed order', [6, 1, 9, 4, 0, 7, 2, 8, 5, 3].map((index) => records(EXAMPLE)[index])],
  ])('US-010-AC5: lists the earliest start first, for records %s', (_, items) => {
    const app = open();
    app.answer(items);

    app.type('8 February 2024');

    expect(app.view()).toEqual(FEBRUARY_8);
  });

  it('US-010-AC5: cuts the times to the minute', () => {
    const alerts: Alert[] = [
      ['2024-02-07 23:00:59', '2024-02-08 00:30:59'],
      ['2024-02-08 10:00:59', '2024-02-08 10:45:59'],
    ];

    expect(on('8 February 2024', ...alerts).rows).toEqual([
      ['7 February 2024, 23:00', '00:30', '1 h 30 min', 'not specified'],
      ['10:00', '10:45', '45 min', 'not specified'],
    ]);
  });

  it('US-010-AC5: writes an end at midnight after the date with its date', () => {
    expect(on('7 February 2024', ['2024-02-07 23:00', '2024-02-08 00:00']).rows).toEqual([
      ['23:00', '8 February 2024, 00:00', '1 h 0 min', 'not specified'],
    ]);
  });

  it('US-010-AC7: shows no alerts for the date on which an alert ends at 00:00', () => {
    expect(on('8 February 2024', ['2024-02-07 23:00', '2024-02-08 00:00'])).toEqual(
      without('8 February 2024'),
    );
  });

  it('US-010-AC6: counts an alert that ends one second after 00:00 as carried over', () => {
    expect(on('8 February 2024', ['2024-02-07 23:00', '2024-02-08 00:00:01'])).toEqual(
      statistics('8 February 2024', figuresOf('0', '0 min', '–', '–'), [
        ['7 February 2024, 23:00', '00:00', '1 h 0 min', 'not specified'],
      ]),
    );
  });

  it('US-010-AC4: counts an alert that starts at 00:00 as started on the date', () => {
    expect(on('8 February 2024', ['2024-02-08 00:00', '2024-02-08 01:00']).figures).toEqual(
      figuresOf('1', '1 h 0 min', '1 h 0 min', '1 h 0 min'),
    );
  });

  // The alert of each case begins the evening before the date and ends the night after it.
  it.each([
    [
      '8 February 2024',
      ['2024-02-07 23:00', '2024-02-09 01:00'],
      '24 h 0 min',
      ['7 February 2024, 23:00', '9 February 2024, 01:00', '26 h 0 min', 'not specified'],
    ],
    [
      '31 March 2024',
      ['2024-03-30 22:00', '2024-04-01 02:00'],
      '23 h 0 min',
      ['30 March 2024, 22:00', '1 April 2024, 02:00', '27 h 0 min', 'not specified'],
    ],
    [
      '27 October 2024',
      ['2024-10-26 22:00', '2024-10-28 02:00'],
      '25 h 0 min',
      ['26 October 2024, 22:00', '28 October 2024, 02:00', '29 h 0 min', 'not specified'],
    ],
  ] as [string, Alert, string, string[]][])(
    'US-010-AC6: gives all of %s to an alert over the whole date',
    (date, alert, total, row) => {
      expect(show(date, [FIRST, alert], '2024-11-20T09:00:00Z')).toEqual(
        statistics(date, figuresOf('0', total, '–', '–'), [row]),
      );
    },
  );

  it('US-010-AC6: counts an alert that began before the first complete day', () => {
    expect(show('2 February 2024', [['2024-02-01 23:00', '2024-02-02 01:00']])).toEqual(
      statistics('2 February 2024', figuresOf('0', '1 h 0 min', '–', '–'), [
        ['1 February 2024, 23:00', '01:00', '2 h 0 min', 'not specified'],
      ]),
    );
  });

  it('US-010-AC5: lists an alert that ends on the day of loading', () => {
    expect(on('11 February 2024', ['2024-02-11 23:00', '2024-02-12 01:00'])).toEqual(
      statistics('11 February 2024', figuresOf('1', '1 h 0 min', '2 h 0 min', '2 h 0 min'), [
        ['23:00', '12 February 2024, 01:00', '2 h 0 min', 'not specified'],
      ]),
    );
  });

  it('US-010-AC4: takes the full duration into the average and the longest, and the part into the total', () => {
    const alerts: Alert[] = [
      ['2024-02-08 10:00', '2024-02-08 10:30'],
      ['2024-02-08 23:00', '2024-02-09 03:00'],
    ];

    expect(on('8 February 2024', ...alerts).figures).toEqual(
      figuresOf('2', '1 h 30 min', '2 h 15 min', '4 h 0 min'),
    );
  });

  it.each(['10:00', '00:00'])(
    'US-010-AC4: counts and lists an alert of no length at %s',
    (time) => {
      expect(on('8 February 2024', [`2024-02-08 ${time}`, `2024-02-08 ${time}`])).toEqual(
        statistics('8 February 2024', figuresOf('1', '0 min', '0 min', '0 min'), [
          [time, time, '0 min', 'not specified'],
        ]),
      );
    },
  );

  it('US-010-AC4: takes the longest alert also from between the first and the last one', () => {
    const alerts: Alert[] = [
      ['2024-02-08 10:00', '2024-02-08 10:20'],
      ['2024-02-08 11:00', '2024-02-08 12:30'],
      ['2024-02-08 13:00', '2024-02-08 13:10'],
    ];

    expect(on('8 February 2024', ...alerts).figures).toEqual(
      figuresOf('3', '2 h 0 min', '40 min', '1 h 30 min'),
    );
  });

  // The hour from 03:00 comes twice on this date, and a time in it means the first of the two.
  it('US-010-AC5: writes the times of the repeated hour as the source gave them', () => {
    const alert: Alert = ['2024-10-27 03:38:59', '2024-10-27 04:04:59'];

    expect(show('27 October 2024', [FIRST, alert], '2024-11-20T09:00:00Z')).toEqual(
      statistics('27 October 2024', figuresOf('1', '1 h 26 min', '1 h 26 min', '1 h 26 min'), [
        ['03:38', '04:04', '1 h 26 min', 'not specified'],
      ]),
    );
  });

  it.each([
    ['2024-02-08 10:00:30', '1 min'],
    ['2024-02-08 10:00:29', '0 min'],
    ['2024-02-08 10:59:30', '1 h 0 min'],
  ])('US-010-AC4: rounds the duration of an alert that ends at %s to %s', (end, text) => {
    const view = on('8 February 2024', ['2024-02-08 10:00', end]);

    expect(view.figures).toEqual(figuresOf('1', text, text, text));
    expect(view.rows.map((row) => row[2])).toEqual([text]);
  });

  it('US-010-AC4: calculates the figures from exact durations', () => {
    // 89 s, 89 s and 92 s: 270 s in all, and 90 s on average.
    const alerts: Alert[] = [
      ['2024-02-08 10:00', '2024-02-08 10:01:29'],
      ['2024-02-08 11:00', '2024-02-08 11:01:29'],
      ['2024-02-08 12:00', '2024-02-08 12:01:32'],
    ];

    expect(on('8 February 2024', ...alerts).figures).toEqual(
      figuresOf('3', '5 min', '2 min', '2 min'),
    );
  });

  it('US-010-AC4: shows the statistics on their own tab only, and the other tabs keep theirs', () => {
    const app = load();
    app.type('8 February 2024');
    expect(app.view()).toEqual(FEBRUARY_8);

    for (const label of OTHER_TABS) {
      app.select(label);
      expect(app.dates()).toEqual([]);
      expect(app.page.querySelector('main dl')).toBeNull();
      expect(app.headings().join()).not.toBe(HEADINGS.join());
      expect(app.notes()).not.toContain(NO_ALERTS);
      // Only the comparison has a date field of its own, and no table before a date.
      const comparison = label === 'Compare a date with yearly averages';
      expect(app.input() !== null).toBe(comparison);
      expect(app.page.querySelectorAll('table')).toHaveLength(comparison ? 0 : 1);
    }

    app.select(TAB);
    expect(app.view()).toEqual(NOTHING);
    expect(app.field().value).toBe('');
  });

  // The first check of each test makes sure that the time zone of the computer really was
  // set: its offset on 1 January 2024, in minutes.
  describe.each([
    ['UTC', 0],
    ['Europe/Kyiv', -120],
    ['America/New_York', 300],
    ['Pacific/Auckland', -780],
  ])('on a computer set to %s', (zone, offset) => {
    beforeEach(() => {
      vi.stubEnv('TZ', zone);
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    const OCTOBER_27 = statistics('27 October 2024', figuresOf('0', '25 h 0 min', '–', '–'), [
      ['26 October 2024, 22:00', '28 October 2024, 02:00', '29 h 0 min', 'not specified'],
    ]);

    it.each([FEBRUARY_8, OCTOBER_27])(
      'US-010-AC5: shows the same for $dates.0 picked in the calendar and typed',
      async (expected) => {
        const alerts: Alert[] = [...EXAMPLE, ['2024-10-26 22:00', '2024-10-28 02:00']];
        const app = load(alerts, '2024-11-20T09:00:00Z');

        await app.click(expected.dates[0]);
        app.leave();
        expect(app.field().value).toBe(expected.dates[0]);
        expect(app.view()).toEqual(expected);

        app.type('');
        app.type(expected.dates[0]);
        app.leave();
        expect(app.view()).toEqual(expected);
      },
    );
  });

  // STEP 3
  // No field, no button of the calendar and no statistics.
  function expectNoPicker(app: ReturnType<typeof open>) {
    expect(app.input()).toBeNull();
    expect(app.toggle()).toBeNull();
    expect(app.calendar()).toBeNull();
    expect(app.dates()).toEqual([]);
    expect(app.page.querySelector('main dl')).toBeNull();
    expect(app.page.querySelector('table')).toBeNull();
    expect(app.page.textContent).not.toContain(NO_ALERTS);
  }

  // Opens the app on this tab and lets the first request fail.
  const failed = () => {
    const app = open();
    app.request().error(new ProgressEvent('error'));
    app.update();
    return app;
  };

  it('US-010-AC10: shows no date picker while the history is loading', () => {
    const app = open();

    expect(app.page.querySelector('mat-progress-spinner')).not.toBeNull();
    expectNoPicker(app);
  });

  it('US-010-AC10: shows no date picker after loading failed', () => {
    const app = failed();

    expect(app.page.querySelector('[role="alert"]')).not.toBeNull();
    expectNoPicker(app);
  });

  it('US-010-AC10: shows no date picker during a retry, and shows it after success', () => {
    const app = failed();

    app.page.querySelector<HTMLButtonElement>('main button')!.click();
    app.update();
    expect(app.page.querySelector('mat-progress-spinner')).not.toBeNull();
    expectNoPicker(app);

    app.answer(records(EXAMPLE));
    expect(app.field().value).toBe('');
    expect(app.toggle()).not.toBeNull();
    app.type('8 February 2024');
    expect(app.dates()).toEqual(['8 February 2024']);
  });
});
