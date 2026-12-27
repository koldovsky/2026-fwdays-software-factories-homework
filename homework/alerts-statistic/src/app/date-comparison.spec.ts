import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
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

// The example of the story: the complete days are 30 December 2023 to 4 January 2024.
const EXAMPLE: Alert[] = [
  ['2023-12-29 10:00', '2023-12-29 11:00'],
  ['2023-12-31 23:00', '2024-01-01 02:00'],
  ['2024-01-03 10:00', '2024-01-03 11:20'],
];

// The example is loaded on 5 January 2024 at 12:00 in Kyiv.
const LOADED = '2024-01-05T10:00:00Z';

const TAB = 'Compare a date with yearly averages';

const MESSAGE = 'Choose a date from 30 December 2023 to 4 January 2024.';

const ALLOWED = [
  '30 December 2023',
  '31 December 2023',
  '1 January 2024',
  '2 January 2024',
  '3 January 2024',
  '4 January 2024',
];

// Texts that are not one of the days of the example.
const NOT_A_DAY = [
  '5 January 2024',
  '29 December 2023',
  'yesterday',
  '31 February 2024',
  '3 Januar 2024',
  '3 January',
  '3/1/2024',
  '   ',
];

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

const HEADINGS = ['Year', 'Average total alert time per day', 'Difference'];

// The results of the example, written out from US-009-AC4.
const comparison = (date: string, total: string, in2023: string, in2024: string) => ({
  dates: [date],
  totals: [`Total alert time: ${total}`],
  rows: [
    ['2023 (incomplete)', '30 min', in2023],
    ['2024 (incomplete)', '50 min', in2024],
  ],
  messages: [],
});

const JANUARY_3 = comparison(
  '3 January 2024',
  '1 h 20 min',
  '+50 min (+166.7%)',
  '+30 min (+60.0%)',
);
const AC4 = [
  JANUARY_3,
  comparison('1 January 2024', '2 h 0 min', '+1 h 30 min (+300.0%)', '+1 h 10 min (+140.0%)'),
  comparison('2 January 2024', '0 min', '-30 min (-100.0%)', '-50 min (-100.0%)'),
].map((expected) => ({ date: expected.dates[0], expected }));

// US-009-AC6: without the alert of 31 December 2023.
const WITHOUT_DECEMBER: Alert[] = EXAMPLE.filter(([start]) => !start.startsWith('2023-12-31'));

// US-009-AC7: with an alert that has not ended.
const UNFINISHED: Alert[] = [...EXAMPLE, ['2024-01-04 22:00']];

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
  'Statistics for a date',
];

// The number of the month of a date written as "3 January 2024", counted from the year 0.
const monthOf = (date: string) => {
  const [, month, year] = date.split(' ');
  return Number(year) * 12 + MONTHS.indexOf(month);
};

// The short names, as they are typed.
const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

// A date of 2023 in each month, typed in each of the other forms, and how the app writes it. The
// day is never the number of the month, and never above 12: swapping the two would show.
const TYPED_FORMS = MONTHS.flatMap((month, index) => {
  const day = ((index + 1) % 12) + 1;
  const two = (value: number) => String(value).padStart(2, '0');
  // In October and November the dotted forms with and without zeros are the same text.
  const forms = new Set([
    `${day} ${SHORT_MONTHS[index]} 2023`,
    `2023-${two(index + 1)}-${two(day)}`,
    `${two(day)}.${two(index + 1)}.2023`,
    `${day}.${index + 1}.2023`,
  ]);
  return [...forms].map((typed) => [typed, `${day} ${month} 2023`]);
});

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
  const totals = () => texts(page.querySelectorAll('main p'));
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
    totals,
    headings,
    rows,
    // All that the tab shows of a date.
    view: () => ({ dates: dates(), totals: totals(), rows: rows(), messages: messages() }),
    answer(items: ReturnType<typeof record>[]) {
      request().flush({ items });
      update();
    },
  };
}

const NOTHING = { dates: [], totals: [], rows: [], messages: [] };

// The tab after these alerts were loaded at this time.
function load(alerts: Alert[] = EXAMPLE, loaded = LOADED) {
  vi.setSystemTime(new Date(loaded));
  const app = open();
  app.answer(records(alerts));
  return app;
}

// A history long enough that any reading of a text gives an allowed day: the complete days are
// 2 January 2000 to 14 June 2024.
const loadLong = () => load([['2000-01-01 10:00', '2000-01-01 11:00']], '2024-06-15T09:00:00Z');

const configure = () =>
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } },
    ],
  });

describe('App comparison of a date with yearly averages', () => {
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

  it('US-009-AC1: shows the date picker and no comparison before a date is picked', () => {
    const app = load();

    expect(app.field().value).toBe('');
    expect(app.page.querySelector('main mat-label')?.textContent?.trim()).toBe('Date');
    expect(app.toggle()).not.toBeNull();
    expect(app.calendar()).toBeNull();
    expect(app.view()).toEqual(NOTHING);
  });

  it('US-009-AC1: shows no comparison and no message after the field is emptied', () => {
    const app = load();

    app.type('3 January 2024');
    expect(app.dates()).toEqual(['3 January 2024']);
    app.type('');
    app.leave();
    expect(app.view()).toEqual(NOTHING);

    app.type('yesterday');
    expect(app.messages()).toEqual([MESSAGE]);
    app.type('');
    app.leave();
    expect(app.view()).toEqual(NOTHING);
  });

  it('US-009-AC1: shows only the heading without a complete day', () => {
    const app = load([['2024-01-05 10:00', '2024-01-05 11:00']]);

    expect(app.page.querySelector('main h1')?.textContent?.trim()).toBe(TAB);
    expect(app.input()).toBeNull();
    expect(app.toggle()).toBeNull();
    expect(app.view()).toEqual(NOTHING);
  });

  it('US-009-AC2: allows in the calendar every date from 30 December 2023 to 4 January 2024', async () => {
    const app = load();

    for (const date of ALLOWED) {
      await app.click(date);

      expect(app.calendar()).toBeNull();
      expect(app.field().value).toBe(date);
      expect(app.dates()).toEqual([date]);
      expect(app.messages()).toEqual([]);
    }
  });

  it.each(['29 December 2023', '5 January 2024'])(
    'US-009-AC2: does not allow %s in the calendar',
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

  it('US-009-AC2: names the months in the calendar in words', async () => {
    const app = load();
    await app.cell('4 January 2024');

    const period = document.querySelector<HTMLButtonElement>('.mat-calendar-period-button')!;
    expect(period.textContent?.trim()).toBe('JAN 2024');

    // From the days to the years, and from the year to its months.
    period.click();
    app.update();
    document
      .querySelector<HTMLButtonElement>('.mat-calendar-body-cell[aria-label="2024"]')!
      .click();
    app.update();
    await tick();
    app.update();

    const month = document.querySelector('.mat-calendar-body-cell');
    expect(month?.getAttribute('aria-label')).toBe('January 2024');
  });

  it.each(NOT_A_DAY)(
    'US-009-AC3: shows the message and no comparison for "%s" in the empty field',
    (text) => {
      const app = load();

      app.type(text);

      expect(app.view()).toEqual({ ...NOTHING, messages: [MESSAGE] });
    },
  );

  it.each(NOT_A_DAY)(
    'US-009-AC3: shows the message and no comparison for "%s" after an allowed date',
    (text) => {
      const app = load();
      app.type('3 January 2024');
      expect(app.dates()).toEqual(['3 January 2024']);

      app.type(text);

      expect(app.view()).toEqual({ ...NOTHING, messages: [MESSAGE] });
    },
  );

  it('US-009-AC3: keeps the message while one text that is not a date follows another', () => {
    const app = load();

    app.type('3');
    app.type('3 Ja');
    expect(app.view()).toEqual({ ...NOTHING, messages: [MESSAGE] });

    app.leave();
    expect(app.field().value).toBe('3 Ja');
    expect(app.view()).toEqual({ ...NOTHING, messages: [MESSAGE] });
  });

  it.each(['5 January 2024', 'yesterday'])(
    'US-009-AC3: takes the message away when an allowed date follows "%s"',
    (text) => {
      const app = load();
      app.type(text);
      expect(app.messages()).toEqual([MESSAGE]);

      app.type('3 January 2024');

      expect(app.messages()).toEqual([]);
      expect(app.dates()).toEqual(['3 January 2024']);
    },
  );

  it.each([
    '5',
    '2024',
    '03/01/2024',
    '3 January',
    '3 January 24',
    '3 January 2024 10:00',
    '31 February 2024',
    '3 January 0024',
    '0 January 2024',
    'on 3 January 2024',
    '3 Januar 2024',
    // Dates that do not exist.
    '31.02.2024',
    '2023-02-29',
    '30 Feb 2024',
    '0.1.2024',
    '2024-00-10',
    '13.13.2024',
    // Forms that are not accepted.
    '03.01.24',
    '2024-1-3',
    '3. 1. 2024',
    '3 Jan. 2024',
    '3 Janu 2024',
    '03-01-2024',
    '2024.01.03',
    '01.2024',
    '2024-01-03T10:00',
    '03.01.0024',
    // A date with more before or after it.
    'on 2024-01-03',
    'on 03.01.2024',
    '03.01.2024 10:00',
  ])('US-009-AC3: does not select a day for "%s"', (text) => {
    const app = loadLong();

    app.type(text);
    app.leave();

    expect(app.field().value).toBe(text);
    expect(app.view()).toEqual({
      ...NOTHING,
      messages: ['Choose a date from 2 January 2000 to 14 June 2024.'],
    });
  });

  it.each([...TYPED_FORMS, ['05.03.2023', '5 March 2023'], ['3 Sept 2023', '3 September 2023']])(
    'US-009-AC3: reads "%s" as %s',
    (typed, date) => {
      const app = loadLong();

      app.type(typed);
      expect(app.messages()).toEqual([]);
      expect(app.dates()).toEqual([date]);

      app.leave();
      expect(app.field().value).toBe(date);
    },
  );

  // 5 January 2024 and 29 December 2023 are next to the complete days of the example.
  it.each([
    ['5 Jan 2024', '5 January 2024'],
    ['2024-01-05', '5 January 2024'],
    ['05.01.2024', '5 January 2024'],
    ['5.1.2024', '5 January 2024'],
    ['29 Dec 2023', '29 December 2023'],
    ['2023-12-29', '29 December 2023'],
    ['29.12.2023', '29 December 2023'],
  ])('US-009-AC3: shows the message and no comparison for "%s", which is %s', (typed, date) => {
    const app = load();

    app.type(typed);
    app.leave();

    expect(app.field().value).toBe(date);
    expect(app.view()).toEqual({ ...NOTHING, messages: [MESSAGE] });
  });

  it.each([
    '3 JANUARY 2024',
    '3 january 2024',
    '03 January 2024',
    '  3   January   2024  ',
    '3 JAN 2024',
    '3 jan 2024',
    '03 Jan 2024',
    '  3   Jan   2024  ',
    '  2024-01-03  ',
    '  03.01.2024  ',
  ])('US-009-AC3: accepts "%s" and writes it in the usual form', (text) => {
    const app = load();

    app.type(text);
    expect(app.dates()).toEqual(['3 January 2024']);
    expect(app.messages()).toEqual([]);

    app.leave();
    expect(app.field().value).toBe('3 January 2024');
  });

  it('US-009-AC3: accepts 29 February 2024, and not 29 February 2023', () => {
    const app = loadLong();

    app.type('29 February 2024');
    expect(app.dates()).toEqual(['29 February 2024']);

    app.type('29 February 2023');
    expect(app.dates()).toEqual([]);
    expect(app.messages()).toEqual(['Choose a date from 2 January 2000 to 14 June 2024.']);
  });

  it.each(MONTHS)(
    'US-009-AC3: takes the text of a date in %s picked in the calendar, typed again',
    async (month) => {
      const app = load([['2023-12-01 10:00', '2023-12-01 11:00']], '2025-01-10T10:00:00Z');
      const date = `15 ${month} 2024`;
      await app.click(date);
      const written = app.field().value;
      app.type('');
      expect(app.dates()).toEqual([]);

      app.type(written);

      expect(written).toBe(date);
      expect(app.dates()).toEqual([date]);
      expect(app.messages()).toEqual([]);
    },
  );

  // The comparison of this date, after these alerts were loaded at this time.
  function compare(date: string, alerts: Alert[] = EXAMPLE, loaded = LOADED) {
    const app = load(alerts, loaded);
    app.type(date);
    return app.view();
  }

  it.each(AC4)(
    'US-009-AC4: compares $date, picked in the calendar, with the two years',
    async ({ date, expected }) => {
      const app = load();

      await app.click(date);

      expect(app.view()).toEqual(expected);
      expect(app.headings()).toEqual(HEADINGS);
    },
  );

  it.each(AC4)('US-009-AC4: compares $date, typed, with the two years', ({ date, expected }) => {
    const app = load();

    app.type(date);

    expect(app.view()).toEqual(expected);
    expect(app.headings()).toEqual(HEADINGS);
  });

  it.each([
    ['31 March 2024', '23 h 0 min'],
    ['27 October 2024', '25 h 0 min'],
  ])('US-009-AC4: gives %s, when the clocks change, its real length', (date, total) => {
    const alerts: Alert[] = [
      ['2024-03-01 10:00', '2024-03-01 11:00'],
      ['2024-03-30 22:00', '2024-04-01 02:00'],
      ['2024-10-26 22:00', '2024-10-28 02:00'],
    ];

    expect(compare(date, alerts, '2024-11-20T09:00:00Z').totals).toEqual([
      `Total alert time: ${total}`,
    ]);
  });

  it('US-009-AC4: counts the part after midnight of an alert that began before the first complete day', () => {
    // Complete days: 30 December 2023 and 4 more. The alert began on the day of the earliest record.
    const alerts: Alert[] = [['2023-12-29 23:00', '2023-12-30 01:00']];

    expect(compare('30 December 2023', alerts)).toEqual({
      dates: ['30 December 2023'],
      totals: ['Total alert time: 1 h 0 min'],
      rows: [
        ['2023 (incomplete)', '30 min', '+30 min (+100.0%)'],
        ['2024 (incomplete)', '0 min', '+1 h 0 min'],
      ],
      messages: [],
    });
  });

  it('US-009-AC4: counts the part before midnight of an alert that ends on the day of loading', () => {
    const alerts: Alert[] = [
      ['2024-01-01 10:00', '2024-01-01 11:00'],
      ['2024-01-04 23:00', '2024-01-05 01:00'],
    ];

    expect(compare('4 January 2024', alerts)).toEqual({
      dates: ['4 January 2024'],
      totals: ['Total alert time: 1 h 0 min'],
      // Complete days: 2 to 4 January 2024.
      rows: [['2024 (incomplete)', '20 min', '+40 min (+200.0%)']],
      messages: [],
    });
  });

  it('US-009-AC4: gives nothing to the day that begins when an alert ends at 00:00', () => {
    const alerts: Alert[] = [...EXAMPLE.slice(0, 2), ['2024-01-02 23:00', '2024-01-03 00:00']];

    expect(compare('3 January 2024', alerts).totals).toEqual(['Total alert time: 0 min']);
  });

  it('US-009-AC4: does not mark a whole year, and counts all its days, also in a year without alerts', () => {
    // 6100 hours from 1 January 2024: 1000 min a day over the 366 days of 2024.
    const alerts: Alert[] = [
      ['2022-12-31 10:00', '2022-12-31 11:00'],
      ['2024-01-01 00:00', '2024-09-11 05:00'],
    ];

    expect(compare('1 June 2023', alerts, '2026-01-01T10:00:00Z').rows).toEqual([
      ['2023', '0 min', '0 min'],
      ['2024', '16 h 40 min', '-16 h 40 min (-100.0%)'],
      ['2025', '0 min', '0 min'],
    ]);
  });

  // Complete days: 1 January 2023 and the days before the time of loading.
  const BEFORE_2023: Alert = ['2022-12-31 10:00', '2022-12-31 11:00'];
  const TWO_DAYS = '2023-01-03T10:00:00Z';
  const THREE_DAYS = '2023-01-04T10:00:00Z';

  // The difference of this date from the average of 2023.
  const difference = (date: string, alerts: Alert[], loaded: string) =>
    compare(date, [BEFORE_2023, ...alerts], loaded).rows[0]?.[2];

  it('US-009-AC4: rounds a difference of half a minute away from zero in both directions', () => {
    // 1 min, and 0: the average is 30 s.
    const alerts: Alert[] = [['2023-01-01 10:00', '2023-01-01 10:01']];

    expect(difference('1 January 2023', alerts, TWO_DAYS)).toBe('+1 min (+100.0%)');
    TestBed.resetTestingModule();
    configure();
    expect(difference('2 January 2023', alerts, TWO_DAYS)).toBe('-1 min (-100.0%)');
  });

  it.each([
    ['+1 min (+75.0%)', '2023-01-01 10:01:10', '2023-01-02 10:00:50'],
    ['-1 min (-75.0%)', '2023-01-01 10:00:10', '2023-01-02 10:01'],
  ])(
    'US-009-AC4: gives %s for half a minute from an average that is no whole number of minutes',
    (expected, first, second) => {
      // With the third day, without an alert or with 50 s, the average is 40 s.
      const alerts: Alert[] = [
        ['2023-01-01 10:00', first],
        ['2023-01-02 10:00', second],
        ...(expected.startsWith('-') ? [['2023-01-03 10:00', '2023-01-03 10:00:50'] as Alert] : []),
      ];

      expect(difference('1 January 2023', alerts, THREE_DAYS)).toBe(expected);
    },
  );

  it('US-009-AC4: calculates the difference from the average before rounding', () => {
    // 0 and 2 min 58 s: the average is 1 min 29 s.
    const alerts: Alert[] = [['2023-01-02 10:00', '2023-01-02 10:02:58']];

    expect(difference('2 January 2023', alerts, TWO_DAYS)).toBe('+1 min (+100.0%)');
  });

  it('US-009-AC4: rounds half of a tenth of a percent away from zero', () => {
    // 665 s on 1 January, 2000 s on the three days: a fall of 0.25% from an average of 666.7 s.
    const alerts: Alert[] = [
      ['2023-01-01 10:00', '2023-01-01 10:11:05'],
      ['2023-01-02 10:00', '2023-01-02 10:11:05'],
      ['2023-01-03 10:00', '2023-01-03 10:11:10'],
    ];

    expect(difference('1 January 2023', alerts, THREE_DAYS)).toBe('-0 min (-0.3%)');
  });

  it('US-009-AC4: keeps the sign of a difference that rounds to 0', () => {
    // 1 h 10 min, and 40 s more: the average is 20 s above the first.
    const alerts: Alert[] = [
      ['2023-01-01 10:00', '2023-01-01 11:10'],
      ['2023-01-02 10:00', '2023-01-02 11:10:40'],
    ];

    expect(difference('1 January 2023', alerts, TWO_DAYS)).toBe('-0 min (-0.5%)');
    TestBed.resetTestingModule();
    configure();
    expect(difference('2 January 2023', alerts, TWO_DAYS)).toBe('+0 min (+0.5%)');
  });

  it('US-009-AC4: writes no difference from an average above 0 as "0 min (0.0%)"', () => {
    const alerts: Alert[] = [
      ['2023-01-01 10:00', '2023-01-01 11:00'],
      ['2023-01-02 10:00', '2023-01-02 11:00'],
    ];

    expect(difference('1 January 2023', alerts, TWO_DAYS)).toBe('0 min (0.0%)');
  });

  it('US-009-AC5: shows only the results of the new date after another date', async () => {
    const app = load();
    await app.click('3 January 2024');
    expect(app.view()).toEqual(JANUARY_3);

    for (const { date, expected } of [AC4[1], AC4[2]]) {
      await app.click(date);
      expect(app.view()).toEqual(expected);
    }

    app.type('3 January 2024');
    expect(app.view()).toEqual(JANUARY_3);
  });

  // The alert that is left out also gave 1 January 2024 its two hours: the average of 2024 is 20 min.
  it('US-009-AC6: shows 0 min and no percentage for a year without alert time', () => {
    expect(compare('3 January 2024', WITHOUT_DECEMBER).rows).toEqual([
      ['2023 (incomplete)', '0 min', '+1 h 20 min'],
      ['2024 (incomplete)', '20 min', '+1 h 0 min (+300.0%)'],
    ]);
  });

  it('US-009-AC6: shows "0 min" as the difference of a date without alerts from an average of 0', () => {
    expect(compare('2 January 2024', WITHOUT_DECEMBER).rows[0]).toEqual([
      '2023 (incomplete)',
      '0 min',
      '0 min',
    ]);
  });

  it.each(AC4)(
    'US-009-AC7: keeps the results of $date with an alert that has not ended',
    ({ date, expected }) => {
      expect(compare(date, UNFINISHED)).toEqual(expected);
    },
  );

  it('US-009-AC4: shows the comparison on its own tab only, and the other tables stay on theirs', () => {
    const app = load();
    app.type('3 January 2024');
    expect(app.view()).toEqual(JANUARY_3);

    for (const label of OTHER_TABS) {
      app.select(label);
      // "Statistics for a date" has a date picker of its own; no date, total or table of the
      // comparison.
      expect(app.input() !== null).toBe(label === 'Statistics for a date');
      expect(app.dates()).toEqual([]);
      expect(app.totals()).toEqual([]);
      expect(app.headings().join()).not.toBe(HEADINGS.join());
      // The tabs with an answer have a table of their own.
      expect(app.page.querySelectorAll('table')).toHaveLength(
        label === 'Statistics for a date' ? 0 : 1,
      );
    }

    app.select(TAB);
    expect(app.view()).toEqual(NOTHING);
    expect(app.field().value).toBe('');
  });

  // No field, no button of the calendar and no comparison.
  function expectNoPicker(app: ReturnType<typeof open>) {
    expect(app.input()).toBeNull();
    expect(app.toggle()).toBeNull();
    expect(app.calendar()).toBeNull();
    expect(app.dates()).toEqual([]);
    expect(app.page.querySelector('table')).toBeNull();
    expect(app.page.textContent).not.toContain('Total alert time');
  }

  // Opens the app on this tab and lets the first request fail.
  const failed = () => {
    const app = open();
    app.request().error(new ProgressEvent('error'));
    app.update();
    return app;
  };

  it('US-009-AC8: shows no date picker while the history is loading', () => {
    const app = open();

    expect(app.page.querySelector('mat-progress-spinner')).not.toBeNull();
    expectNoPicker(app);
  });

  it('US-009-AC8: shows no date picker after loading failed', () => {
    const app = failed();

    expect(app.page.querySelector('[role="alert"]')).not.toBeNull();
    expectNoPicker(app);
  });

  it('US-009-AC8: shows no date picker during a retry, and shows it after success', () => {
    const app = failed();

    app.page.querySelector<HTMLButtonElement>('main button')!.click();
    app.update();
    expect(app.page.querySelector('mat-progress-spinner')).not.toBeNull();
    expectNoPicker(app);

    app.answer(records(EXAMPLE));
    expect(app.field().value).toBe('');
    expect(app.toggle()).not.toBeNull();
    app.type('3 January 2024');
    expect(app.view()).toEqual(JANUARY_3);
  });

  // The first check of each test makes sure that the time zone of the computer really was
  // set: its offset on 1 January 2024, in minutes.
  describe.each([
    ['UTC', 0],
    ['Europe/Kyiv', -120],
    ['America/New_York', 300],
    ['Pacific/Auckland', -780],
    ['Africa/Cairo', -120],
  ])('on a computer set to %s', (zone, offset) => {
    beforeEach(() => {
      vi.stubEnv('TZ', zone);
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    // The first and the last complete day, the days next to them, and the time of loading.
    it.each([
      {
        first: ['10 March 2024', '2024-03-10'],
        last: ['31 March 2024', '2024-03-31'],
        before: ['9 March 2024', '2024-03-09'],
        after: ['1 April 2024', '2024-04-01'],
      },
      {
        first: ['26 April 2024', '2024-04-26'],
        last: ['27 October 2024', '2024-10-27'],
        before: ['25 April 2024', '2024-04-25'],
        after: ['28 October 2024', '2024-10-28'],
      },
    ])(
      'US-009-AC2: gives the same limits from $first.0 to $last.0',
      async ({ first, last, before, after }) => {
        const app = load([[`${before[1]} 10:00`, `${before[1]} 11:00`]], `${after[1]}T09:00:00Z`);

        expect(app.field().getAttribute('min')).toBe(first[1]);
        expect(app.field().getAttribute('max')).toBe(last[1]);
        expect((await app.cell(before[0])).getAttribute('aria-disabled')).toBe('true');
        if (monthOf(after[0]) === monthOf(last[0])) {
          expect((await app.cell(after[0])).getAttribute('aria-disabled')).toBe('true');
        } else {
          // A month without an allowed day: the calendar does not go there.
          await app.cell(last[0]);
          const next = document.querySelector('.mat-calendar-next-button')!;
          expect(next.matches('[disabled], [aria-disabled="true"]')).toBe(true);
        }
        for (const [date] of [first, last]) {
          await app.click(date);
          expect(app.field().value).toBe(date);
          expect(app.dates()).toEqual([date]);
        }
        for (const [date] of [before, after]) {
          app.type(date);
          expect(app.dates()).toEqual([]);
          expect(app.messages()).toEqual([`Choose a date from ${first[0]} to ${last[0]}.`]);
        }
      },
    );

    it.each(['10 March 2024', '31 March 2024', '26 April 2024', '27 October 2024'])(
      'US-009-AC3: gives for %s the same date from the calendar and from typing',
      async (date) => {
        const app = load([['2024-03-01 10:00', '2024-03-01 11:00']], '2024-11-20T09:00:00Z');

        await app.click(date);
        app.leave();
        expect(app.field().value).toBe(date);
        expect(app.dates()).toEqual([date]);

        app.type('');
        app.type(date);
        app.leave();
        expect(app.field().value).toBe(date);
        expect(app.dates()).toEqual([date]);
      },
    );

    it.each([
      ['10 March 2024', 'Total alert time: 1 h 0 min'],
      ['31 March 2024', 'Total alert time: 23 h 0 min'],
      ['26 April 2024', 'Total alert time: 2 h 0 min'],
      ['27 October 2024', 'Total alert time: 25 h 0 min'],
    ])(
      'US-009-AC4: gives for %s the same total from the calendar and from typing',
      async (date, total) => {
        const alerts: Alert[] = [
          ['2024-03-01 10:00', '2024-03-01 11:00'],
          ['2024-03-10 10:00', '2024-03-10 11:00'],
          ['2024-03-30 22:00', '2024-04-01 02:00'],
          ['2024-04-26 10:00', '2024-04-26 12:00'],
          ['2024-10-26 22:00', '2024-10-28 02:00'],
        ];
        const app = load(alerts, '2024-11-20T09:00:00Z');

        await app.click(date);
        expect(app.totals()).toEqual([total]);

        app.type('');
        app.type(date);
        expect(app.totals()).toEqual([total]);
      },
    );

    it.each([
      ['2024-03-31', '31 March 2024', 'Total alert time: 23 h 0 min'],
      ['26.04.2024', '26 April 2024', 'Total alert time: 2 h 0 min'],
    ])('US-009-AC3: reads "%s" as %s there too', (typed, date, total) => {
      const alerts: Alert[] = [
        ['2024-03-01 10:00', '2024-03-01 11:00'],
        ['2024-03-30 22:00', '2024-04-01 02:00'],
        ['2024-04-26 10:00', '2024-04-26 12:00'],
      ];
      const app = load(alerts, '2024-11-20T09:00:00Z');

      app.type(typed);
      app.leave();

      expect(app.field().value).toBe(date);
      expect(app.dates()).toEqual([date]);
      expect(app.totals()).toEqual([total]);
    });

    it('US-009-AC2: marks today in Kyiv in the calendar', async () => {
      // 5 January 2024 at 00:30 in Kyiv.
      const app = load(EXAMPLE, '2024-01-04T22:30:00Z');

      await app.cell('4 January 2024');

      const today = document.querySelector('.mat-calendar-body-today');
      expect(today?.closest('button')?.getAttribute('aria-label')).toBe('5 January 2024');
    });
  });
});
