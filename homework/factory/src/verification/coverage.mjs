import {ensure} from './gates.mjs';

// Перевірка повноти публічного контракту AiChat до резервування Run.
export function verifyCoverage(markdown, cases) {
  const requirements = [...markdown.matchAll(/^- (FR-\d+)\b/gm)].map(m=>m[1]);
  const criteria = [...markdown.matchAll(/^- (AC-\d+) \[(FR-\d+)\]/gm)].map(m=>m.slice(1));
  const ids = new Set(criteria.map(([id])=>id));
  ensure(requirements.length && new Set(requirements).size===requirements.length &&
    criteria.length && ids.size===criteria.length, 'BLOCKED · порожній або неоднозначний перелік FR/AC.');
  for (const fr of requirements) {
    ensure(criteria.some(([,parent])=>parent===fr),'BLOCKED · немає критерію для '+fr);
  }
  ensure(new Set(cases.map(c=>c.id)).size===cases.length &&
    cases.every(c=>typeof c.id==='string' && c.id.trim() && ids.has(c.criterion)),
    'BLOCKED · повтор або невідомий сценарій.');
  for (const [ac,fr] of criteria) {
    ensure(requirements.includes(fr),'BLOCKED · невідома вимога для '+ac);
    ensure(cases.some(c=>c.criterion===ac),'BLOCKED · немає відкритої перевірки '+ac);
  }
  return {requirements:requirements.length,criteria:criteria.length,cases:cases.length};
}
