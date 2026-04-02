/**
 * PhonePe Lambda entry point.
 *
 * Routes:
 *   POST  /api/payment/initiate
 *   POST  /api/payment/callback       ← PhonePe webhook (server-to-server)
 *   GET   /api/payment/status/{transactionId}
 *   GET   /api/health
 */

import { corsHeaders, parseEvent, respond } from '../../shared/http.mjs';
import { initiate, callback, status, health } from './handlers.mjs';

export const handler = async (event) => {
  const { method, path, origin, headers, body } = parseEvent(event);

  // CORS preflight
  if (method === 'OPTIONS') {
    return { statusCode: 200, headers: corsHeaders(origin), body: '' };
  }

  if (!process.env.PHONEPE_CLIENT_ID || !process.env.PHONEPE_CLIENT_SECRET) {
    console.error('[PhonePe] Missing required env vars: PHONEPE_CLIENT_ID / PHONEPE_CLIENT_SECRET');
    return respond(500, { success: false, message: 'Server misconfigured' }, origin);
  }

  try {
    // POST /api/payment/initiate
    if (method === 'POST' && path.endsWith('/api/payment/initiate')) {
      return await initiate(body, origin);
    }

    // POST /api/payment/callback
    if (method === 'POST' && path.endsWith('/api/payment/callback')) {
      return await callback(body, headers, origin);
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
    console.error('[PhonePe] Unhandled error:', err);
    return respond(500, { success: false, message: 'Internal server error', error: err.message }, origin);
  }
};
