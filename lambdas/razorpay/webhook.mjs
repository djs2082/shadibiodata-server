/**
 * Razorpay webhook and payment signature verification.
 *
 * Razorpay uses HMAC-SHA256 for both:
 *  1. Payment verification (frontend sends payment_id + order_id + signature)
 *  2. Webhook verification (X-Razorpay-Signature header)
 */

import { createHmac } from 'crypto';

/**
 * Verify a payment made via Razorpay checkout.
 * Called after the user completes payment on the frontend.
 *
 * Signature = HMAC-SHA256( orderId + "|" + paymentId, keySecret )
 */
export function verifyPaymentSignature({ razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
  const secret    = process.env.RAZORPAY_KEY_SECRET;
  const payload   = `${razorpayOrderId}|${razorpayPaymentId}`;
  const expected  = createHmac('sha256', secret).update(payload).digest('hex');
  return expected === razorpaySignature;
}

/**
 * Verify a server-to-server webhook from Razorpay.
 * Razorpay sends X-Razorpay-Signature header with the request.
 *
 * Signature = HMAC-SHA256( rawBody, webhookSecret )
 */
export function verifyWebhookSignature(rawBody, signature) {
  const secret   = process.env.RAZORPAY_WEBHOOK_SECRET;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  return expected === signature;
}
