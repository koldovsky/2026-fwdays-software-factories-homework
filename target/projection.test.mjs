import test from 'node:test';
import assert from 'node:assert/strict';
import { projectDeposit } from './projection.mjs';

// Requirement: CALC-01

const money = value => Number(value.toFixed(2));

test('annual 12% is accrued as 1% each month', () => {
  const years = projectDeposit({
    initialAmount: 1000,
    rate: 12,
    ratePeriod: 'annual',
    monthlyContribution: 0,
  });
  assert.equal(years[0].year, 1);
  assert.equal(money(years[0].balance), 1126.83);
  assert.equal(money(years[0].interest), 126.83);
});

test('monthly 1% produces the same one-year balance', () => {
  const years = projectDeposit({
    initialAmount: 1000,
    rate: 1,
    ratePeriod: 'monthly',
    monthlyContribution: 0,
  });
  assert.equal(money(years[0].balance), 1126.83);
});

test('monthly contribution is added before that month interest', () => {
  const years = projectDeposit({
    initialAmount: 0,
    rate: 1,
    ratePeriod: 'monthly',
    monthlyContribution: 100,
  });
  assert.equal(money(years[0].contributions), 1200);
  assert.equal(money(years[0].interest), 80.93);
  assert.equal(money(years[0].balance), 1280.93);
});

test('zero rate adds contributions without interest', () => {
  const years = projectDeposit({
    initialAmount: 1000,
    rate: 0,
    ratePeriod: 'annual',
    monthlyContribution: 100,
  });
  assert.equal(money(years[0].contributions), 2200);
  assert.equal(money(years[0].interest), 0);
  assert.equal(money(years[0].balance), 2200);
});

test('projection contains one row for each of ten years', () => {
  const years = projectDeposit({
    initialAmount: 100,
    rate: 0,
    ratePeriod: 'annual',
    monthlyContribution: 0,
  });
  assert.equal(years.length, 10);
  assert.deepEqual(years.map(row => row.year), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});
