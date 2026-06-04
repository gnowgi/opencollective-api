import Order from '../../models/Order';

import upi from './upi';

/**
 * Razorpay payment provider — India Collective fork.
 *
 * Razorpay is the gateway onto Indian payment rails (UPI today; netbanking,
 * RuPay cards, wallets later). Each rail is a payment-method `type`; `upi` is
 * the first, currently a mock (see ./upi.ts).
 */

/** Process orders paid through Razorpay, dispatched by payment-method type. */
async function processOrder(order: typeof Order) {
  switch (order.paymentMethod.type) {
    case 'upi': // Fall through
    default:
      return upi.processOrder(order);
  }
}

export default {
  // payment method types (rails) reachable through Razorpay
  types: {
    default: upi,
    upi,
  },
  processOrder,
};
