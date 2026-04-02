/**
 * AWS Lambda handler — PhonePe Payment API
 *
 * Routes (configure in API Gateway):
 *   POST   /api/payment/initiate
 *   POST   /api/payment/callback
 *   GET    /api/payment/status/{transactionId}
 *   GET    /api/health
 *
 * Environment variables:
 *   PHONEPE_CLIENT_ID, PHONEPE_CLIENT_SECRET, PHONEPE_CLIENT_VERSION
 *   PHONEPE_API_BASE, REDIRECT_URL, CALLBACK_URL, FRONTEND_URL
 *   PAYMENTS_TABLE       DynamoDB table name (default: ShadiBiodataPayments)
 *   DYNAMODB_ENDPOINT    Set to http://localhost:8000 for local testing only
 *   NODE_ENV
 */

import { v4 as uuidv4 } from 'uuid';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';

// ─── DynamoDB client ──────────────────────────────────────────────────────────
// DYNAMODB_ENDPOINT is only set locally. In Lambda, the IAM role handles auth.

const dbClient = new DynamoDBClient(
  process.env.DYNAMODB_ENDPOINT
    ? {
        endpoint:    process.env.DYNAMODB_ENDPOINT,   // e.g. http://localhost:8000
        region:      'local',
        credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
      }
    : {}  // in Lambda: uses IAM role + region automatically
);

const dynamo = DynamoDBDocumentClient.from(dbClient);
const TABLE  = process.env.PAYMENTS_TABLE || 'ShadiBiodataPayments';

async function dbGet(merchantOrderId) {
  const { Item } = await dynamo.send(
    new GetCommand({ TableName: TABLE, Key: { merchantOrderId } })
  );
  return Item || null;
}

async function dbPut(record) {
  await dynamo.send(
    new PutCommand({ TableName: TABLE, Item: record })
  );
}

// ─── Config ───────────────────────────────────────────────────────────────────

const PHONEPE = {
  clientId:      process.env.PHONEPE_CLIENT_ID,
  clientSecret:  process.env.PHONEPE_CLIENT_SECRET,
  clientVersion: process.env.PHONEPE_CLIENT_VERSION || '1',
  baseUrl:       process.env.PHONEPE_API_BASE || 'https://api-preprod.phonepe.com/apis/pg-sandbox',
  redirectUrl:   process.env.REDIRECT_URL    || 'https://shadibiodata.com/payment-status',
  callbackUrl:   process.env.CALLBACK_URL    || 'https://your-api-gateway-url/api/payment/callback',
};

const ALLOWED_ORIGINS = (process.env.FRONTEND_URL || 'https://shadibiodata.com,http://localhost:5173')
  .split(',').map((o) => o.trim()).filter(Boolean);

// ─── OAuth2 token cache (valid within a warm Lambda instance) ─────────────────

let tokenCache = { accessToken: null, expiresAt: 0 };

// ─── Helpers ──────────────────────────────────────────────────────────────────

function corsHeaders(origin) {
  const allowedOrigin = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin':      allowedOrigin,
    'Access-Control-Allow-Methods':     'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':     'Content-Type, Authorization',
    'Access-Control-Allow-Credentials': 'true',
    'Content-Type':                     'application/json',
  };
}

function respond(statusCode, body, origin) {
  return { statusCode, headers: corsHeaders(origin), body: JSON.stringify(body) };
}

async function getAccessToken() {
  const now = Date.now();
  if (tokenCache.accessToken && tokenCache.expiresAt > now + 60_000) {
    return tokenCache.accessToken;
  }

  const response = await fetch(`${PHONEPE.baseUrl}/v1/oauth/token`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type:     'client_credentials',
      client_id:      PHONEPE.clientId,
      client_secret:  PHONEPE.clientSecret,
      client_version: PHONEPE.clientVersion,
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`PhonePe OAuth failed (${response.status}): ${text}`);
  }

  const data = await response.json();
  if (!data.access_token) {
    throw new Error(`PhonePe OAuth returned no token: ${JSON.stringify(data)}`);
  }

  tokenCache = {
    accessToken: data.access_token,
    expiresAt:   now + (data.expires_in ?? 3600) * 1000,
  };
  console.log(`[PhonePe] Token refreshed. Expires in ${data.expires_in}s`);
  return tokenCache.accessToken;
}

async function verifyWebhookToken(bearerToken) {
  try {
    const response = await fetch(`${PHONEPE.baseUrl}/v1/oauth/token/introspect`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token:         bearerToken,
        client_id:     PHONEPE.clientId,
        client_secret: PHONEPE.clientSecret,
      }),
    });
    const data = await response.json();
    return data.active === true;
  } catch (err) {
    console.error('[PhonePe] Webhook token introspect error:', err.message);
    return false;
  }
}

function mapState(state) {
  switch ((state || '').toUpperCase()) {
    case 'COMPLETED': return 'SUCCESS';
    case 'PENDING':   return 'PENDING';
    case 'FAILED':    return 'FAILED';
    case 'CANCELLED': return 'FAILED';
    default:          return state || 'UNKNOWN';
  }
}

// ─── Route handlers ───────────────────────────────────────────────────────────

async function handleInitiate(body, origin) {
  const { amount, customerName, customerPhone, customerEmail, templateName } = body;

  if (!amount || Number(amount) < 1) {
    return respond(400, { success: false, message: 'Invalid amount' }, origin);
  }

  const merchantOrderId = 'ORD_' + uuidv4().replace(/-/g, '').substring(0, 24).toUpperCase();
  const accessToken     = await getAccessToken();

  const orderPayload = {
    merchantOrderId,
    amount:      Math.round(Number(amount) * 100), // rupees → paise
    expireAfter: 1200,
    metaInfo: {
      udf1: customerName  || '',
      udf2: customerPhone || '',
      udf3: customerEmail || '',
      udf4: templateName  || '',
    },
    paymentFlow: {
      type:    'PG_CHECKOUT',
      message: 'Payment for Biodata Download — ShadiBiodata.com',
      merchantUrls: {
        redirectUrl: `${PHONEPE.redirectUrl}?transactionId=${merchantOrderId}`,
      },
    },
  };

  const ppRes  = await fetch(`${PHONEPE.baseUrl}/checkout/v2/pay`, {
    method:  'POST',
    headers: { 'Authorization': `O-Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body:    JSON.stringify(orderPayload),
  });
  const ppData = await ppRes.json();
  console.log('[PhonePe] Create order response:', JSON.stringify(ppData));

  const checkoutUrl = ppData.redirectUrl || ppData.checkoutPageUrl;

  if (!ppRes.ok || !checkoutUrl) {
    console.error('[PhonePe] Order creation failed:', ppData);
    return respond(400, { success: false, message: ppData.message || 'Failed to create payment order', error: ppData }, origin);
  }

  // Persist to DynamoDB
  await dbPut({
    merchantOrderId,
    phonePeOrderId: ppData.orderId || null,
    amount:         Number(amount),
    status:         'PENDING',
    customerName:   customerName  || null,
    customerPhone:  customerPhone || null,
    customerEmail:  customerEmail || null,
    templateName:   templateName  || null,
    createdAt:      new Date().toISOString(),
    updatedAt:      new Date().toISOString(),
    ttl:            Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 90, // auto-delete after 90 days
  });

  return respond(200, {
    success:       true,
    message:       'Payment initiated',
    transactionId: merchantOrderId,
    redirectUrl:   checkoutUrl,
  }, origin);
}

async function handleCallback(body, headers, origin) {
  console.log('[PhonePe] Webhook received. Body:', JSON.stringify(body));

  const authHeader  = headers['authorization'] || headers['Authorization'] || '';
  const bearerToken = authHeader.replace(/^O-Bearer\s+/i, '').trim();

  if (!bearerToken) {
    console.warn('[PhonePe] Webhook: missing Authorization header');
    return respond(401, { success: false, message: 'Unauthorized' }, origin);
  }

  const tokenValid = await verifyWebhookToken(bearerToken);
  if (!tokenValid) {
    console.warn('[PhonePe] Webhook: token verification failed');
    return respond(401, { success: false, message: 'Unauthorized' }, origin);
  }

  const { type, payload } = body;
  const merchantOrderId   = payload?.merchantOrderId;

  if (!merchantOrderId) {
    return respond(400, { success: false, message: 'Missing merchantOrderId in payload' }, origin);
  }

  // Cross-verify with PhonePe status API (source of truth)
  const accessToken = await getAccessToken();
  const statusRes   = await fetch(
    `${PHONEPE.baseUrl}/checkout/v2/order/${merchantOrderId}/status`,
    { headers: { 'Authorization': `O-Bearer ${accessToken}` } }
  );
  const statusData = await statusRes.json();
  console.log('[PhonePe] Status (from callback):', JSON.stringify(statusData));

  const status = mapState(statusData.state);
  const record = await dbGet(merchantOrderId) || {};

  await dbPut({
    ...record,
    merchantOrderId,
    phonePeOrderId: statusData.orderId || payload?.orderId || record.phonePeOrderId,
    amount:         record.amount || (statusData.amount ? statusData.amount / 100 : 0),
    status,
    webhookType:    type,
    updatedAt:      new Date().toISOString(),
    createdAt:      record.createdAt || new Date().toISOString(),
  });

  return respond(200, { success: true }, origin);
}

async function handleStatus(transactionId, origin) {
  const accessToken = await getAccessToken();

  const ppRes  = await fetch(
    `${PHONEPE.baseUrl}/checkout/v2/order/${transactionId}/status`,
    { headers: { 'Authorization': `O-Bearer ${accessToken}` } }
  );
  const ppData = await ppRes.json();
  console.log('[PhonePe] Status check response:', JSON.stringify(ppData));

  const localRecord = await dbGet(transactionId);

  if (!ppRes.ok) {
    return respond(200, {
      success:              false,
      paymentSuccess:       false,
      transactionId,
      phonepeTransactionId: localRecord?.phonePeOrderId || null,
      amount:               localRecord?.amount,
      status:               localRecord?.status || 'UNKNOWN',
      message:              ppData.message || 'Could not verify payment status',
    }, origin);
  }

  const status    = mapState(ppData.state);
  const isSuccess = status === 'SUCCESS';
  const amountRs  = ppData.amount != null ? ppData.amount / 100 : localRecord?.amount;

  await dbPut({
    ...(localRecord || {}),
    merchantOrderId: transactionId,
    status,
    phonePeOrderId:  ppData.orderId || localRecord?.phonePeOrderId,
    amount:          amountRs,
    updatedAt:       new Date().toISOString(),
    createdAt:       localRecord?.createdAt || new Date().toISOString(),
  });

  return respond(200, {
    success:              true,
    paymentSuccess:       isSuccess,
    transactionId,
    phonepeTransactionId: ppData.orderId,
    amount:               amountRs,
    status,
    message: isSuccess ? 'Payment successful' : `Payment ${status.toLowerCase()}`,
  }, origin);
}

async function handleHealth(origin) {
  let tokenOk  = false;
  let dynamoOk = false;

  try { await getAccessToken(); tokenOk = true; } catch (_) {}
  try {
    // Lightweight DynamoDB check — just read a non-existent key
    await dbGet('__health_check__');
    dynamoOk = true;
  } catch (_) {}

  return respond(200, {
    status:      'ok',
    timestamp:   new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    phonepeMode: PHONEPE.baseUrl.includes('preprod') ? 'UAT/Sandbox' : 'Production',
    dynamoTable: TABLE,
    dynamoLocal: !!process.env.DYNAMODB_ENDPOINT,
    tokenCached: tokenOk,
    dynamoOk,
  }, origin);
}

// ─── Lambda entry point ───────────────────────────────────────────────────────

export const handler = async (event) => {
  const method = event.httpMethod || event.requestContext?.http?.method || '';
  const path   = event.path       || event.rawPath || '';
  const origin = event.headers?.['origin'] || event.headers?.['Origin'] || '';

  // CORS preflight
  if (method === 'OPTIONS') {
    return { statusCode: 200, headers: corsHeaders(origin), body: '' };
  }

  if (!PHONEPE.clientId || !PHONEPE.clientSecret) {
    console.error('Missing PHONEPE_CLIENT_ID or PHONEPE_CLIENT_SECRET');
    return respond(500, { success: false, message: 'Server misconfigured' }, origin);
  }

  try {
    const body = event.body
      ? (event.isBase64Encoded
          ? JSON.parse(Buffer.from(event.body, 'base64').toString())
          : JSON.parse(event.body))
      : {};

    if (method === 'POST' && path.endsWith('/api/payment/initiate')) {
      return await handleInitiate(body, origin);
    }

    if (method === 'POST' && path.endsWith('/api/payment/callback')) {
      return await handleCallback(body, event.headers || {}, origin);
    }

    if (method === 'GET' && path.includes('/api/payment/status/')) {
      const transactionId =
        event.pathParameters?.transactionId ||
        path.split('/api/payment/status/')[1]?.split('?')[0];
      if (!transactionId) {
        return respond(400, { success: false, message: 'Missing transactionId' }, origin);
      }
      return await handleStatus(transactionId, origin);
    }

    if (method === 'GET' && path.endsWith('/api/health')) {
      return await handleHealth(origin);
    }

    return respond(404, { success: false, message: 'Route not found' }, origin);

  } catch (err) {
    console.error('[Lambda] Unhandled error:', err);
    return respond(500, { success: false, message: 'Internal server error', error: err.message }, origin);
  }
};
