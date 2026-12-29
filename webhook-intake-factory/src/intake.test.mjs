import test from 'node:test';
import assert from 'node:assert/strict';
import { createIntake } from './intake.mjs';

test('creates a valid order and stores it', () => {
  const intake = createIntake();
  const result = intake.handle({
    eventId: 'evt_pub_1',
    type: 'order.created',
    customer: 'buyer@example.com',
    amount: 12000,
    currency: 'UAH',
  });

  assert.equal(result.status, 'created');
  assert.equal(result.eventId, 'evt_pub_1');
  assert.equal(result.order.orderId, 'ord_1');
  assert.equal(result.order.amount, 12000);
  assert.equal(intake.list().length, 1);
  assert.equal(intake.stats().created, 1);
});

test('rejects missing eventId as invalid', () => {
  const intake = createIntake();
  const result = intake.handle({
    type: 'order.created',
    customer: 'buyer@example.com',
    amount: 5000,
    currency: 'USD',
  });

  assert.equal(result.status, 'invalid');
  assert.equal(intake.list().length, 0);
  assert.equal(intake.stats().invalid, 1);
});

test('ignores unsupported event type', () => {
  const intake = createIntake();
  const result = intake.handle({
    eventId: 'evt_pub_2',
    type: 'user.ping',
    customer: 'buyer@example.com',
    amount: 5000,
    currency: 'EUR',
  });

  assert.equal(result.status, 'ignored');
  assert.equal(intake.list().length, 0);
  assert.equal(intake.stats().ignored, 1);
});
