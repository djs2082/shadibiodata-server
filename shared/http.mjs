/**
 * Shared HTTP helpers — CORS headers and Lambda response builder.
 * Used by all payment gateway Lambdas.
 */

const ALLOWED_ORIGINS = (process.env.FRONTEND_URL || 'https://shadibiodata.com,http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

export function corsHeaders(origin) {
  const allowed = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin':      allowed,
    'Access-Control-Allow-Methods':     'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':     'Content-Type, Authorization, X-Razorpay-Signature',
    'Access-Control-Allow-Credentials': 'true',
    'Content-Type':                     'application/json',
  };
}

/** Build a Lambda-compatible HTTP response. Body is auto-serialized. */
export function respond(statusCode, body, origin) {
  return {
    statusCode,
    headers: corsHeaders(origin),
    body:    JSON.stringify(body),
  };
}

/** Parse the Lambda event body (handles base64 encoding from API Gateway). */
export function parseBody(event) {
  if (!event.body) return {};
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString()
    : event.body;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/** Extract common fields from a Lambda event. */
export function parseEvent(event) {
  return {
    method: event.httpMethod || event.requestContext?.http?.method || '',
    path:   event.path       || event.rawPath || '',
    origin: event.headers?.['origin'] || event.headers?.['Origin'] || '',
    headers: event.headers || {},
    pathParameters: event.pathParameters || {},
    body: parseBody(event),
  };
}
