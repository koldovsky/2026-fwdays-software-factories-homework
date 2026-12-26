import { Moment, toMoment } from './kyiv-time';

const KNOWN_CAUSES = ['missile', 'drone', 'ballistic', 'massive-drone'] as const;

/** A cause of the contract, or "misaligned" for any other. */
export type Cause = (typeof KNOWN_CAUSES)[number] | 'misaligned';

const toCause = (name: string): Cause =>
  KNOWN_CAUSES.find((known) => known === name) ?? 'misaligned';

export interface Alert {
  start: Moment;
  end: Moment | null;
  durationMs: number | null;
  causes: Cause[];
}

/** A record of the response, with its `created_at` already read. */
export interface AlertRecord {
  state: 0 | 1;
  causes: string[];
  at: Moment;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function readRecord(value: unknown): AlertRecord {
  if (isObject(value)) {
    const { state, causes, created_at } = value;
    if (
      (state === 0 || state === 1) &&
      Array.isArray(causes) &&
      causes.every((cause) => typeof cause === 'string') &&
      typeof created_at === 'string'
    ) {
      return { state, causes, at: toMoment(created_at) };
    }
  }
  throw new Error('A record does not have the form of the contract.');
}

// One record that cannot be read fails the whole response: leaving it out would make the
// answers wrong without a sign.
export function readRecords(body: unknown): AlertRecord[] {
  const items = isObject(body) ? body['items'] : null;
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('The response has no list of records.');
  }
  return items.map(readRecord);
}

export function toAlerts(records: AlertRecord[]): Alert[] {
  const alerts: Alert[] = [];
  let active: Alert | null = null;
  // `created_at` sorts as text. The response may list the records in any order.
  const ordered = [...records].sort((a, b) => a.at.kyiv.localeCompare(b.at.kyiv));
  for (const record of ordered) {
    if (record.state === 1 && !active) {
      active = { start: record.at, end: null, durationMs: null, causes: [] };
      alerts.push(active);
    }
    // An end with no active alert is ignored, with its causes.
    if (!active) continue;

    // Every record of the alert counts for its causes, the end record too.
    active.causes = [...new Set([...active.causes, ...record.causes.map(toCause)])];
    if (record.state === 0) {
      active.end = record.at;
      active.durationMs = active.end.instant - active.start.instant;
      active = null;
    }
  }
  return alerts;
}
