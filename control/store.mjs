// Reads what the factory has saved: check reports, reviewer's conclusions and acceptance records.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { cases, digest, oracleOf } from './evaluate.mjs';

export const TASK = 'ORDERS-01';
export const TARGET = 'target/parse.mjs';
export const short = sha => sha.slice(0, 12);

// The three versions that a verdict, a review and an acceptance are tied to.
export const versions = () => ({
  sha256: digest(readFileSync(TARGET)),
  contract: digest(readFileSync('target/task.md')),
  oracle: oracleOf(cases)
});
export const same = (left, right) => ['sha256', 'contract', 'oracle'].every(key => left[key] === right[key]);

const list = folder => existsSync(folder) ? readdirSync(folder) : [];
const readAll = folder => list(folder).filter(name => name.endsWith('.json'))
  .map(name => ({ ...JSON.parse(readFileSync(`${folder}/${name}`, 'utf8')), file: `${folder}/${name}` }));
const newestFirst = field => (left, right) => right[field].localeCompare(left[field]);

export const reports = mode => list(`runs/${mode}`).flatMap(series => readAll(`runs/${mode}/${series}`)).sort(newestFirst('started'));
export const reviews = () => readAll('runs/reviews').sort(newestFirst('finished'));
export const acceptances = () => readAll('accepted').sort(newestFirst('accepted'));

// A result in plain words, for people.
export const words = result => {
  if (!Array.isArray(result?.orders) || !Array.isArray(result.errors)) return JSON.stringify(result);
  const orders = result.orders.map(order => `${order.id} ${order.address} ${order.quantity}`).join('; ') || 'немає';
  const errors = result.errors.map(error => `рядок ${error.line} ${error.code}`).join('; ') || 'немає';
  return `замовлення: ${orders} · помилки: ${errors}`;
};

// Saves a review only when it ends with the verdict line that reviewer.md asks for.
export function saveReview(text) {
  const verdict = [...(text ?? '').matchAll(/Review: (no defect found|defect found)/g)].at(-1)?.[1];
  if (!verdict) return;
  const review = { ...versions(), finished: new Date().toISOString(), verdict, text };
  mkdirSync('runs/reviews', { recursive: true });
  // The same text for the same version is one review, even if two hooks deliver it.
  const name = `${short(review.sha256)}-${short(digest(review.contract + review.oracle + text))}.json`;
  writeFileSync(`runs/reviews/${name}`, JSON.stringify(review, null, 2));
}
