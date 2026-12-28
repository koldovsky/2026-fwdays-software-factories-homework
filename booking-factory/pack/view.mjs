// How the page shows BOOK-01: its title, the known defect in words, and every case with rooms
// as rows and time as the axis. It returns plain data, and the engine makes the markup. Nothing
// here takes part in a verdict. The answers it describes may come from any candidate, so every
// function here takes any parsed JSON.
import { fileURLToPath } from 'node:url';
import { loadCases } from '../lib/json-cases.mjs';

const SOURCES = { public: 'target/public-cases.json', holdout: 'holdout-cases.json' };

export function about() {
  return {
    title: 'Бронювання кімнат без перетинів',
    defect: { checkId: 'H04', headline: 'Демонстраційна версія з дефектом приймає бронювання, яке накриває вже зайнятий час' },
    groups: { public: 'відкриті випадки', holdout: 'приховані випадки' },
    // The forms of a count: for 1, for 2 to 4 and for 5 or more.
    counted: {
      public: ['відкритий випадок', 'відкриті випадки', 'відкритих випадків'],
      holdout: ['прихований випадок', 'приховані випадки', 'прихованих випадків']
    },
    // What a rule asks, in one sentence, for the first screen.
    rules: { R10: 'Кімнаті потрібно стільки вільних хвилин до і після бронювання, скільки просить запит (gapMinutes).' },
    versions: {
      defective: 'з дефектом', fixed: 'виправлена',
      'wrong-order': 'з неправильним порядком', 'added-import': 'з доданим імпортом',
      'first-release': 'перший випуск агента', 'defective-py': 'з дефектом (Python)', 'fixed-py': 'виправлена (Python)'
    }
  };
}

export function cases() {
  return loadCases(fileURLToPath(new URL('.', import.meta.url))).flatMap(({ name, cases: list }) =>
    list.map(({ id, rule, args, expected }) => ({ id, rule, group: name, source: SOURCES[name], input: args, expected })));
}

// The limit counts UTF-16 units, as the engine does, and a pair is never split.
const cut = (value, max) => {
  const text = String(value);
  if (text.length <= max) return text;
  let out = '';
  for (const point of text) {
    if (out.length + point.length >= max) break;
    out += point;
  }
  return `${out}…`;
};
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasOnly = (value, ...names) => isObject(value) && Object.keys(value).length === names.length &&
  names.every(name => Object.hasOwn(value, name));
// Plain characters only, so that one id cannot read like two, or like another one.
const isPlainId = value => typeof value === 'string' && /^[A-Za-z0-9._-]+$/.test(value);

// The short forms are only for an answer of exactly the shape of the requirement; anything else
// is shown as it is, so that a wrong answer does not read like a right one.
export function say(answer) {
  if (hasOnly(answer, 'accepted', 'reason', 'conflictIds') && Array.isArray(answer.conflictIds) && answer.conflictIds.every(isPlainId)) {
    const { accepted, reason, conflictIds } = answer;
    if (accepted === true && reason === null && conflictIds.length === 0) return 'прийнято';
    if (accepted === false && typeof reason === 'string' && /^[A-Z_]+$/.test(reason)) {
      return cut(conflictIds.length ? `${reason} (${conflictIds.join(', ')})` : reason, 80);
    }
  }
  if (hasOnly(answer, 'threw')) return 'виняток';
  return cut(`інша відповідь: ${JSON.stringify(answer)}`, 80);
}

// The same reading of a time as the requirement states; a date that does not exist is refused.
function toTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(value)) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time) || `${new Date(time).toISOString().slice(0, 16)}Z` !== value) return null;
  return time;
}

const isName = value => typeof value === 'string' && value.length > 0;

function slot(value) {
  if (!isObject(value) || !isName(value.roomId)) return null;
  const [start, end] = [toTime(value.start), toTime(value.end)];
  return start === null || end === null || end <= start ? null : { id: value.id, roomId: value.roomId, start, end };
}

const HOUR = 3600000;
// Narrow enough to stay readable on a narrow window, wide enough for two side by side.
const WIDTH = 390;
const LEFT = 86;
const TOP = 24;
// A lane holds its label above its bar, so that no border runs through a text.
const LANE = 38;
const BAR = 18;
// About the widest a character of a label gets.
const CHARACTER = 7.5;

// The free minutes between two bookings that do not overlap, or null when they do.
const freeBetween = (one, other) => one.end <= other.start ? (other.start - one.end) / 60000
  : other.end <= one.start ? (one.start - other.end) / 60000 : null;

// What the dashed boxes mean, in words, for a request that asks for free time.
function gapNotes(wanted, bookings, minutes) {
  const same = bookings.filter(item => item.roomId === wanted.roomId);
  const short = same.map(item => [item, freeBetween(wanted, item)]).filter(([, free]) => free !== null && free < minutes);
  return [
    `Пунктир біля запиту: вільний час, якого вимагає правило R10 (gapMinutes = ${minutes}): ${minutes} хв до запиту і ${minutes} хв після.`,
    ...short.slice(0, 4).map(([item, free]) => `Між бронюванням ${cut(item.id, 16)} і запитом вільних хвилин: ${free}, а потрібно ${minutes}. `
      + 'За R10 це конфлікт, хоча самі часи не перетинаються.'),
    ...(short.length ? ['Суцільний червоний відрізок: частина бронювання, що заходить у потрібний вільний час.'] : [])
  ];
}

export function draw(input, answer) {
  const [request, existing] = input;
  const wanted = slot(request);
  if (wanted === null) return { why: 'запит без кімнати, з неправильним часом або кінцем не пізніше початку' };
  // The free time asked for before and after the request. Only the request has it.
  const minutes = Object.hasOwn(request, 'gapMinutes') ? request.gapMinutes : 0;
  if (!(Number.isInteger(minutes) && minutes >= 0)) return { why: 'gapMinutes запиту не є цілим числом нуль або більше' };
  const gap = minutes * 60000;
  if (!Array.isArray(existing)) return { why: 'existing не є списком' };
  const bookings = existing.map(slot);
  if (!bookings.every(item => item !== null && isName(item.id))) return { why: 'в existing є неправильний запис' };
  if (bookings.length > 40) return { why: 'забагато бронювань для одного малюнка' };
  const all = [{ start: wanted.start - gap, end: wanted.end + gap }, ...bookings];
  const from = Math.floor(Math.min(...all.map(item => item.start)) / HOUR) * HOUR;
  const to = Math.ceil(Math.max(...all.map(item => item.end)) / HOUR) * HOUR;
  const hours = (to - from) / HOUR;
  if (hours > 36) return { why: 'бронювання розкидані більш ніж на тридцять шість годин' };

  const x = time => Math.round((LEFT + (time - from) / (to - from) * (WIDTH - LEFT - 24)) * 10) / 10;
  const rooms = [...new Set([...bookings.map(item => item.roomId), wanted.roomId])];
  const conflicts = isObject(answer) && Array.isArray(answer.conflictIds) ? answer.conflictIds : [];
  const height = TOP + rooms.length * (2 * LANE + 10);
  const shapes = [];
  const width = item => Math.round((x(item.end) - x(item.start)) * 10) / 10;
  const every = Math.max(1, Math.ceil(hours / 6));
  for (let hour = 0; hour <= hours; hour += every) {
    const at = x(from + hour * HOUR);
    shapes.push({ type: 'line', x1: at, y1: TOP - 6, x2: at, y2: height, kind: 'axis' });
    shapes.push({ type: 'text', x: at - 16, y: 12, text: new Date(from + hour * HOUR).toISOString().slice(11, 16), kind: 'axis' });
  }
  const bar = (item, y, kind, label) => {
    shapes.push({ type: 'rect', x: x(item.start), y: y + 15, w: width(item), h: BAR, kind });
    // The free time around the request is an area of its own and has no label.
    if (!label) return;
    const at = Math.max(LEFT, Math.min(x(item.start), WIDTH - 4 - label.length * CHARACTER));
    shapes.push({ type: 'text', x: Math.round(at * 10) / 10, y: y + 11, text: cut(label, 80), kind });
  };
  // The part of a booking inside the free time of the request, thick enough to be seen.
  const intrusion = (start, end, y) => {
    if (end <= start) return;
    shapes.push({ type: 'rect', x: x(start), y: y + 15, w: Math.max(5, width({ start, end })), h: BAR, kind: 'hit' });
  };
  rooms.forEach((room, index) => {
    const y = TOP + index * (2 * LANE + 10);
    shapes.push({ type: 'text', x: 4, y: y + 28, text: cut(`кімната ${room}`, 13), kind: 'plain' });
    for (const item of bookings.filter(booking => booking.roomId === room)) {
      const clash = conflicts.includes(item.id);
      bar(item, y, clash ? 'alert' : 'plain', `${cut(item.id, 16)}${clash ? ' конфлікт' : ''}`);
    }
    if (room === wanted.roomId) {
      if (gap) {
        bar({ start: wanted.start - gap, end: wanted.start }, y + LANE, 'soft', '');
        bar({ start: wanted.end, end: wanted.end + gap }, y + LANE, 'soft', '');
      }
      bar(wanted, y + LANE, 'main', `запит: ${cut(say(answer), 24)}`);
      if (gap) {
        for (const item of bookings.filter(booking => booking.roomId === room && freeBetween(wanted, booking) !== null)) {
          intrusion(Math.max(item.start, wanted.start - gap), Math.min(item.end, wanted.start), y);
          intrusion(Math.max(item.start, wanted.end), Math.min(item.end, wanted.end + gap), y);
        }
      }
    }
  });
  return {
    width: WIDTH, height, title: cut(`Розклад: запит і наявні бронювання, відповідь ${say(answer)}`, 80), shapes,
    ...(gap ? { notes: gapNotes(wanted, bookings, minutes) } : {})
  };
}
