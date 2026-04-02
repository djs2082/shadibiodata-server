/**
 * Razorpay Lambda entry point.
 *
 * Routes:
 *   POST  /api/payment/initiate      ← Create Razorpay order (call from frontend)
 *   POST  /api/payment/verify        ← Verify payment after checkout (call from frontend)
 *   POST  /api/payment/webhook       ← Razorpay server-to-server webhook
 *   GET   /api/payment/status/{id}   ← Check payment status
 *   GET   /api/health
 */

import { corsHeaders, parseEvent, respond } from '../../shared/http.mjs';
import { initiate, verify, webhook, status, health } from './handlers.mjs';

export const handler = async (event) => {
  const { method, path, origin, headers, body } = parseEvent(event);

  // CORS preflight
  if (method === 'OPTIONS') {
    return { statusCode: 200, headers: corsHeaders(origin), body: '' };
  }

  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    console.error('[Razorpay] Missing required env vars: RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET');
    return respond(500, { success: false, message: 'Server misconfigured' }, origin);
  }

  try {
    // POST /api/payment/initiate
    if (method === 'POST' && path.endsWith('/api/payment/initiate')) {
      return await initiate(body, origin);
    }

    // POST /api/payment/verify (frontend calls this after Razorpay checkout completes)
    if (method === 'POST' && path.endsWith('/api/payment/verify')) {
      return await verify(body, origin);
    }

    // POST /api/payment/webhook (Razorpay server-to-server)
    if (method === 'POST' && path.endsWith('/api/payment/webhook')) {
      // Pass raw body string for HMAC verification
      const rawBody = event.isBase64Encoded
        ? Buffer.from(event.body, 'base64').toString()
        : (event.body || '');
      return await webhook(body, rawBody, headers, origin);
    }

    // GET /api/payment/status/{transactionId}
    if (method === 'GET' && path.includes('/api/payment/status/')) {
      const transactionId =
        event.pathParameters?.transactionId ||
        path.split('/api/payment/status/')[1]?.split('?')[0];
      if (!transactionId) {
        return respond(400, { success: false, message: 'Missing transactionId' }, origin);
      }
      return await status(transactionId, origin);
    }

    // GET /api/health
    if (method === 'GET' && path.endsWith('/api/health')) {
      return await health(origin);
    }

    return respond(404, { success: false, message: 'Route not found' }, origin);

  } catch (err) {
    console.error('[Razorpay] Unhandled error:', err);
    return respond(500, { success: false, message: 'Internal server error', error: err.message }, origin);
  }
};
