// Naive initial implementation (known defects for baseline verification):
// 1. Does not deduplicate repeated eventId (creates duplicate orders).
// 2. Does not detect payload conflict for an existing eventId.
// 3. Weak validation (accepts negative/float amount, lowercase currency, untrimmed strings).
// 4. Returns internal object references (mutation leaks state).

export function createIntake() {
  const orders = [];
  const stats = { created: 0, duplicate: 0, conflict: 0, ignored: 0, invalid: 0 };

  return {
    handle(event) {
      if (!event || typeof event !== 'object' || !event.eventId) {
        stats.invalid++;
        return { status: 'invalid', reason: 'missing_event_id' };
      }

      if (event.type !== 'order.created') {
        stats.ignored++;
        return { status: 'ignored', reason: 'unsupported_type' };
      }

      const order = {
        orderId: `ord_${orders.length + 1}`,
        eventId: event.eventId,
        customer: event.customer,
        amount: event.amount,
        currency: event.currency,
      };
      orders.push(order);
      stats.created++;
      return { status: 'created', eventId: order.eventId, order };
    },

    list() {
      return orders;
    },

    stats() {
      return { ...stats };
    },
  };
}
