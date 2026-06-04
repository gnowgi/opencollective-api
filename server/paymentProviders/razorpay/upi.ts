import { pick } from 'lodash';

import { maxInteger } from '../../constants/math';
import { TransactionTypes } from '../../constants/transactions';
import { getFxRate, roundCentsAmount } from '../../lib/currency';
import {
  createRefundTransaction,
  getHostFee,
  getHostFeeSharePercent,
  getPlatformTip,
  isPlatformTipEligible,
} from '../../lib/payments';
import models from '../../models';
import { PaymentProviderServiceWithoutRecurring } from '../types';

/**
 * UPI (Unified Payments Interface) payment method — India Collective fork.
 *
 * UPI is India's real-time retail payment system; a collect/intent settles
 * within seconds, so — unlike the `opencollective/manual` bank-transfer method —
 * this provider settles the order IMMEDIATELY (no `waitToCharge`), mirroring how
 * Stripe's card flow completes an order in one step.
 *
 * This is the MOCK implementation: it simulates a successful UPI collection and
 * records a mock Razorpay payment id + UPI reference (RRN / UTR) on the
 * transaction so the public ledger shows a verifiable-looking payment trail.
 * The Razorpay-sandbox implementation will replace `chargeViaUpi()` with a real
 * API call + webhook confirmation, keeping the same transaction shape.
 */

/**
 * Donor balance is unknown (the money lives in the payer's bank/UPI app), so —
 * like the manual method — we report Infinity (capped to maxInteger for GraphQL).
 */
async function getBalance(): Promise<number> {
  return maxInteger;
}

/**
 * Simulate a successful UPI collection. Returns the kind of metadata a real
 * Razorpay UPI charge would yield. Replace this with a sandbox API call later.
 */
function chargeViaUpi(order): {
  razorpayPaymentId: string;
  upiTransactionId: string;
  vpa: string;
  status: 'captured';
} {
  const rand = (n: number) =>
    Math.random()
      .toString(36)
      .slice(2, 2 + n);
  // Razorpay payment ids look like `pay_<14 alphanumerics>`; UPI RRN/UTR is a 12-digit number.
  const razorpayPaymentId = `pay_MOCK${rand(10)}`;
  const upiTransactionId = String(Math.floor(100000000000 + Math.random() * 899999999999));
  const vpa = order.data?.vpa || 'donor@upi';
  return { razorpayPaymentId, upiTransactionId, vpa, status: 'captured' };
}

/**
 * Process an order paid via UPI. Builds the same double-entry CREDIT transaction
 * as the manual method, then annotates it with the (mock) UPI/Razorpay trail.
 */
async function processOrder(order) {
  const host = await order.collective.getHostCollective();

  // In some tests/flows the order may not carry a payment method yet.
  if (!order.paymentMethod) {
    order.paymentMethod = { service: 'razorpay', type: 'upi' };
  }

  const hostFeeSharePercent = await getHostFeeSharePercent(order);
  const isSharedRevenue = !!hostFeeSharePercent;

  const amount = order.totalAmount;
  const currency = order.currency;
  const hostCurrency = host.currency;
  const hostCurrencyFxRate = await getFxRate(order.currency, hostCurrency);
  const amountInHostCurrency = roundCentsAmount(order.totalAmount * hostCurrencyFxRate, hostCurrency);

  const hostFee = await getHostFee(order);
  const hostFeeInHostCurrency = roundCentsAmount(hostFee * hostCurrencyFxRate, hostCurrency);

  const platformTipEligible = await isPlatformTipEligible(order);
  const platformTip = getPlatformTip(order);
  const platformTipInHostCurrency = roundCentsAmount(platformTip * hostCurrencyFxRate, hostCurrency);

  // UPI carries no payment-processor fee in this mock (real Razorpay UPI MDR is
  // currently nil for most flows); honour an explicitly provided fee if present.
  const paymentProcessorFee = order.data?.paymentProcessorFee || 0;
  const paymentProcessorFeeInHostCurrency =
    order.data?.paymentProcessorFeeInHostCurrency ||
    roundCentsAmount(paymentProcessorFee * hostCurrencyFxRate, hostCurrency) ||
    0;

  // Simulate the UPI collection (replace with Razorpay sandbox call later).
  const upi = chargeViaUpi(order);

  const transactionPayload = {
    ...pick(order, ['CreatedByUserId', 'FromCollectiveId', 'CollectiveId', 'PaymentMethodId']),
    type: TransactionTypes.CREDIT,
    OrderId: order.id,
    amount,
    currency,
    hostCurrency,
    hostCurrencyFxRate,
    amountInHostCurrency,
    hostFeeInHostCurrency,
    taxAmount: order.taxAmount,
    description: order.description,
    paymentProcessorFeeInHostCurrency,
    clearedAt: order.processedAt || new Date(),
    data: {
      hasPlatformTip: platformTip ? true : false,
      isSharedRevenue,
      platformTipEligible,
      platformTip,
      platformTipInHostCurrency,
      hostFeeSharePercent,
      tax: order.data?.tax,
      // India Collective: UPI / Razorpay payment trail (mock for now)
      paymentProvider: 'razorpay',
      paymentMethod: 'upi',
      isMock: true,
      razorpayPaymentId: upi.razorpayPaymentId,
      upiTransactionId: upi.upiTransactionId,
      vpa: upi.vpa,
    },
  };

  return models.Transaction.createFromContributionPayload(transactionPayload);
}

/**
 * Refund a UPI transaction by creating the opposing transaction. As with the
 * manual method, the actual money movement (UPI refund) is handled out-of-band;
 * the real Razorpay implementation will additionally trigger a refund API call.
 */
const refundTransaction = async (transaction, user, reason, refundKind) => {
  return createRefundTransaction(
    transaction,
    0,
    { ...transaction.data, refundReason: reason },
    user,
    null,
    null,
    refundKind,
  );
};

const upiProvider: PaymentProviderServiceWithoutRecurring = {
  features: {
    recurring: false,
    isRecurringManagedExternally: undefined as never,
    // No waitToCharge: UPI settles in real time, so the order completes immediately.
  },
  getBalance,
  processOrder,
  refundTransaction,
};

export default upiProvider;
