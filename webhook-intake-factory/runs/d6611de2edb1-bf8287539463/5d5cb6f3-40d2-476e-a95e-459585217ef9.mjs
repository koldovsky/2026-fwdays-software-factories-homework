const ALLOWED_CURRENCIES = new Set(['UAH', 'USD', 'EUR']);
const MAX_EVENT_ID_LENGTH = 64;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function createIntake() {
  const orders = [];
  const byEventId = new Map();
  const stats = { created: 0, duplicate: 0, conflict: 0, ignored: 0, invalid: 0 };

  function rejectInvalid(reason) {
    stats.invalid++;
    return { status: 'invalid', reason };
  }

  return {
    handle(event) {
      if (!isPlainObject(event)) {
        return rejectInvalid('invalid_event');
      }

      if (typeof event.eventId !== 'string') {
        return rejectInvalid('invalid_event_id');
      }
      const eventId = event.eventId.trim();
      if (eventId.length < 1 || eventId.length > MAX_EVENT_ID_LENGTH) {
        return rejectInvalid('invalid_event_id');
      }

      if (typeof event.type !== 'string' || event.type.trim().length === 0) {
        return rejectInvalid('invalid_type');
      }
      if (event.type !== 'order.created') {
        stats.ignored++;
        return { status: 'ignored', reason: 'unsupported_type' };
      }

      if (typeof event.customer !== 'string') {
        return rejectInvalid('invalid_customer');
      }
      const customer = event.customer.trim();
      if (customer.length === 0) {
        return rejectInvalid('invalid_customer');
      }

      if (typeof event.amount !== 'number' || !Number.isInteger(event.amount) || event.amount <= 0) {
        return rejectInvalid('invalid_amount');
      }

      if (typeof event.currency !== 'string' || !ALLOWED_CURRENCIES.has(event.currency)) {
        return rejectInvalid('invalid_currency');
      }

      const existing = byEventId.get(eventId);
      if (existing) {
        const samePayload =
          existing.customer === customer &&
          existing.amount === event.amount &&
          existing.currency === event.currency;

        if (!samePayload) {
          stats.conflict++;
          return { status: 'conflict', eventId, reason: 'payload_mismatch' };
        }

        stats.duplicate++;
        return { status: 'duplicate', eventId, order: { ...existing } };
      }

      const order = {
        orderId: `ord_${orders.length + 1}`,
        eventId,
        customer,
        amount: event.amount,
        currency: event.currency,
      };
      orders.push(order);
      byEventId.set(eventId, order);
      stats.created++;
      return { status: 'created', eventId, order: { ...order } };
    },

    list() {
      return orders.map(order => ({ ...order }));
    },

    stats() {
      return { ...stats };
    },
  };
}
