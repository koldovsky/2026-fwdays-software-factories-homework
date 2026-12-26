import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AlertHistory } from './alert-history';
import { Alert } from './alerts';

const record = (created_at: string, state: 0 | 1, ...causes: string[]) => ({
  state,
  causes,
  created_at,
});

// Loads these records as the response of the API, and returns what the app made of them.
function load(items: ReturnType<typeof record>[]) {
  const history = TestBed.inject(AlertHistory);
  history.load();
  TestBed.inject(HttpTestingController).expectOne('/api/air-alert/history').flush({ items });
  return history.alerts().map(summary);
}

const summary = (alert: Alert) => ({
  start: alert.start.kyiv,
  end: alert.end?.kyiv ?? null,
  minutes: alert.durationMs === null ? null : alert.durationMs / 60_000,
  causes: [...alert.causes].sort(),
});

// The table of US-002-AC5, oldest first.
const RECORDS = [
  record('2024-02-05 09:00:00', 0),
  record('2024-02-05 10:00:00', 1, 'drone'),
  record('2024-02-05 10:20:00', 1, 'missile', 'drone'),
  record('2024-02-05 11:00:00', 0),
  record('2024-02-05 11:30:00', 0),
  record('2024-02-05 23:00:00', 1),
  record('2024-02-06 02:00:00', 0),
  record('2024-02-06 08:00:00', 1, 'ballistic'),
];

const ALERTS = [
  {
    start: '2024-02-05 10:00:00',
    end: '2024-02-05 11:00:00',
    minutes: 60,
    causes: ['drone', 'missile'],
  },
  { start: '2024-02-05 23:00:00', end: '2024-02-06 02:00:00', minutes: 180, causes: [] },
  { start: '2024-02-06 08:00:00', end: null, minutes: null, causes: ['ballistic'] },
];

describe('AlertHistory', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
  });

  it('US-002-AC5: makes exactly the three alerts of the story from its records', () => {
    expect(load(RECORDS)).toEqual(ALERTS);
  });

  it.each([
    ['newest to oldest', [...RECORDS].reverse()],
    ['a mixed order', [3, 6, 0, 7, 2, 5, 1, 4].map((index) => RECORDS[index])],
  ])('US-002-AC6: makes the same three alerts from records listed from %s', (_order, records) => {
    expect(load(records)).toEqual(ALERTS);
  });

  it('US-002-AC8: makes one alert, with "misaligned" once in place of the unknown causes', () => {
    expect(
      load([
        record('2024-02-05 10:00:00', 1, 'drone', 'missile-drone'),
        record('2024-02-05 10:20:00', 1, 'something-new'),
        record('2024-02-05 11:00:00', 0),
      ]),
    ).toEqual([
      {
        start: '2024-02-05 10:00:00',
        end: '2024-02-05 11:00:00',
        minutes: 60,
        causes: ['drone', 'misaligned'],
      },
    ]);
  });

  it('US-002-AC3: gives its caller no alerts before the answer, nor after a failure', () => {
    const history = TestBed.inject(AlertHistory);
    history.load();
    expect(history.alerts()).toEqual([]);

    TestBed.inject(HttpTestingController)
      .expectOne('/api/air-alert/history')
      .error(new ProgressEvent('error'));

    expect(history.alerts()).toEqual([]);
  });

  it('US-002-AC1: tells its caller that it is loading, and then that it has loaded', () => {
    const history = TestBed.inject(AlertHistory);
    history.load();
    expect(history.state()).toBe('loading');

    TestBed.inject(HttpTestingController)
      .expectOne('/api/air-alert/history')
      .flush({ items: RECORDS });

    expect(history.state()).toBe('loaded');
  });

  it('US-002-AC5: gives an alert the causes of its end record too (requirement 5)', () => {
    expect(
      load([
        // Ignored, with its causes: no alert is active.
        record('2024-02-05 09:00:00', 0, 'ballistic'),
        record('2024-02-05 10:00:00', 1, 'drone'),
        record('2024-02-05 11:00:00', 0, 'drone', 'missile', 'something-new'),
      ]).map((alert) => alert.causes),
    ).toEqual([['drone', 'misaligned', 'missile']]);
  });

  it('US-002-AC10: makes one alert with each of the four causes once, from a record with five', () => {
    expect(
      load([
        record('2024-02-05 10:00:00', 1, 'drone', 'ballistic', 'missile', 'massive-drone', 'drone'),
      ]),
    ).toEqual([
      {
        start: '2024-02-05 10:00:00',
        end: null,
        minutes: null,
        causes: ['ballistic', 'drone', 'massive-drone', 'missile'],
      },
    ]);
  });

  // US-002-AC7 and AC9 need the computer to be set to a time zone. The first check of each
  // test makes sure that it really was: its offset on 1 January 2024, in minutes.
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

    const alert = (start: string, end: string) => load([record(start, 1), record(end, 0)])[0];

    it('US-002-AC7: counts the time that passed when the clocks go forward, and keeps Kyiv days', () => {
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);

      expect(alert('2024-03-31 02:00:00', '2024-03-31 05:00:00').minutes).toBe(120);
      expect(alert('2024-07-01 23:30:00', '2024-07-02 00:30:00')).toEqual({
        start: '2024-07-01 23:30:00',
        end: '2024-07-02 00:30:00',
        minutes: 60,
        causes: [],
      });
    });

    it('US-002-AC9: takes the first of the two repeated hours when the clocks go back', () => {
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);

      expect(alert('2024-10-27 02:30:00', '2024-10-27 03:30:00').minutes).toBe(60);
      expect(alert('2024-10-27 03:45:00', '2024-10-27 05:00:00').minutes).toBe(135);
    });

    // Requirement 6, at the edges of the hour that does not exist and of the hour that comes twice.
    it('US-002-AC7: counts the time that passed between the seconds around the skipped hour', () => {
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);

      expect(alert('2024-03-31 02:59:59', '2024-03-31 04:00:00').minutes).toBe(1 / 60);
    });

    it('US-002-AC9: counts the time that passed at the edges of the repeated hour', () => {
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);

      expect(alert('2024-10-27 02:59:59', '2024-10-27 03:00:00').minutes).toBe(1 / 60);
      expect(alert('2024-10-27 03:00:00', '2024-10-27 03:59:59').minutes).toBe(3599 / 60);
      // 03:59:59 is the first one, so the second 03:00 to 04:00 lies between these two.
      expect(alert('2024-10-27 03:59:59', '2024-10-27 04:00:00').minutes).toBe(3601 / 60);
    });

    // Decision 0012: a time that does not exist in Kyiv cannot be read.
    it('US-002-AC3: fails to load a time that the clocks skip, and gives no alerts', () => {
      expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(offset);

      for (const skipped of ['2024-03-31 03:00:00', '2024-03-31 03:50:00', '2024-03-31 03:59:59']) {
        expect(load([record(skipped, 1), record('2024-03-31 04:10:00', 0)])).toEqual([]);
        expect(TestBed.inject(AlertHistory).state()).toBe('failed');
      }
    });
  });
});
