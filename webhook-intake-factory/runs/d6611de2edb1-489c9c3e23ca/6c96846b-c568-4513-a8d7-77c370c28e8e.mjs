const ALLOWED_CURRENCIES = new Set(['UAH', 'USD', 'EUR']);
const MAX_EVENT_ID_LENGTH = 64;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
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

      // Snapshot every field once to prevent TOCTOU via getters.
      const {
        eventId: rawEventId,
        type: rawType,
        customer: rawCustomer,
        amount,
        currency,
      } = event;

      if (typeof rawEventId !== 'string') {
        return rejectInvalid('invalid_event_id');
      }
      const eventId = rawEventId.trim();
      if (eventId.length < 1 || eventId.length > MAX_EVENT_ID_LENGTH) {
        return rejectInvalid('invalid_event_id');
      }

      if (typeof rawType !== 'string' || rawType.trim().length === 0) {
        return rejectInvalid('invalid_type');
      }
      if (rawType !== 'order.created') {
        stats.ignored++;
        return { status: 'ignored', reason: 'unsupported_type' };
      }

      if (typeof rawCustomer !== 'string') {
        return rejectInvalid('invalid_customer');
      }
      const customer = rawCustomer.trim();
      if (customer.length === 0) {
        return rejectInvalid('invalid_customer');
      }

      if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) {
        return rejectInvalid('invalid_amount');
      }

      if (typeof currency !== 'string' || !ALLOWED_CURRENCIES.has(currency)) {
        return rejectInvalid('invalid_currency');
      }

      const existing = byEventId.get(eventId);
      if (existing) {
        const samePayload =
          existing.customer === customer &&
          existing.amount === amount &&
          existing.currency === currency;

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
        amount,
        currency,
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
