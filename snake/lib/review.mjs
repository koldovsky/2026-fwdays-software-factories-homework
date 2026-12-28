// Відтворення знахідок рев'юера. Слову рев'юера не віримо: кожну знахідку виконуємо на кандидаті й на еталоні.
import { isDeepStrictEqual } from 'node:util';
import { RULES, SCREEN, caseProblem } from './cases.mjs';
import { runCases } from './run.mjs';

export function reviewProblem(value) {
  if (!Array.isArray(value.findings) || !Array.isArray(value.notes)) return 'немає масивів findings і notes';
  const text = item => typeof item === 'string' && item.trim() !== '';
  if (!value.findings.every(item => item && text(item.why))) return 'знахідка без пояснення why';
  if (!value.notes.every(item => item && text(item.text) && [...RULES, SCREEN].includes(item.requirement))) return 'зауваження без тексту або з невідомим ID';
  return null;
}

/**
 * Вирок для кожної знахідки:
 * confirmed — кандидат розходиться з еталоном, а очікування рев'юера з ним збігається;
 * dismissed — кандидат збігається з еталоном;
 * disputed — розходяться обидва або кандидат не виконався, вирішує людина;
 * invalid — вхід чи очікування не відповідають контракту, вирішує людина.
 * Відповідь еталона не повертаємо. failure означає, що не спрацював сам еталон.
 */
export function reproduce(candidate, reference, findings) {
  const results = [];
  for (const [index, finding] of findings.entries()) {
    const { why, ...input } = finding;
    const item = { id: `finding-${index + 1}`, ...input };
    const problem = caseProblem(item);
    if (problem) { results.push({ ...finding, verdict: 'invalid', problem }); continue; }
    // Кожну знахідку виконуємо окремо, щоб збій на одній не приховав решту.
    const truth = runCases(reference, [item]);
    if (truth.failure) return { failure: `еталон, знахідка ${index + 1}: ${truth.failure}` };
    const run = runCases(candidate, [{ ...item, expected: truth.outcomes[0].actual }]);
    if (run.failure) { results.push({ ...finding, verdict: 'disputed', problem: run.failure }); continue; }
    const [{ actual, equal, mutated }] = run.outcomes;
    const right = isDeepStrictEqual(truth.outcomes[0].actual, item.expected);
    results.push({ ...finding, actual, mutated, verdict: equal && !mutated ? 'dismissed' : right ? 'confirmed' : 'disputed' });
  }
  return { results };
}
