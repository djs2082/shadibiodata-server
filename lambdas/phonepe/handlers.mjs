/**
 * PhonePe route handlers.
 * Each function maps 1:1 to an API Gateway route.
 */

import { v4 as uuidv4 } from 'uuid';
import { dbGet, dbPut, dbHealthCheck, buildRecord } from '../../shared/dynamo.mjs';
import { respond } from '../../shared/http.mjs';
import { getAccessToken, verifyWebhookToken, isCachedTokenValid } from './token.mjs';

const BASE        = process.env.PHONEPE_API_BASE  || 'https://api-preprod.phonepe.com/apis/pg-sandbox';
const REDIRECT    = process.env.REDIRECT_URL       || 'https://shadibiodata.com/payment-status';

function mapState(state) {
  switch ((state || '').toUpperCase()) {
    case 'COMPLETED': return 'SUCCESS';
    case 'PENDING':   return 'PENDING';
    case 'FAILED':    return 'FAILED';
    case 'CANCELLED': return 'FAILED';
    default:          return state || 'UNKNOWN';
  }
}

// ─── POST /api/payment/initiate ───────────────────────────────────────────────

export async function initiate(body, origin) {
  const { amount, customerName, customerPhone, customerEmail, templateName } = body;

  if (!amount || Number(amount) < 1) {
    return respond(400, { success: false, message: 'Invalid amount' }, origin);
  }

  const merchantOrderId = 'ORD_PP_' + uuidv4().replace(/-/g, '').substring(0, 20).toUpperCase();
  const accessToken     = await getAccessToken();

  const orderPayload = {
    merchantOrderId,
    amount:      Math.round(Number(amount) * 100), // rupees → paise
    expireAfter: 1200,
    metaInfo: {
      udf1: templateName  || '',
      udf2: customerName  || '',
      udf3: customerPhone || '',
      udf4: customerEmail || '',
    },
    paymentFlow: {
      type:    'PG_CHECKOUT',
      message: 'Payment for Biodata Template — ShadiBiodata.com',
      merchantUrls: {
        redirectUrl: `${REDIRECT}?transactionId=${merchantOrderId}&gateway=phonepe`,
      },
    },
  };

  const ppRes  = await fetch(`${BASE}/checkout/v2/pay`, {
    method:  'POST',
    headers: { 'Authorization': `O-Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body:    JSON.stringify(orderPayload),
  });
  const ppData = await ppRes.json();
  console.log('[PhonePe] Create order:', JSON.stringify(ppData));

  const checkoutUrl = ppData.redirectUrl || ppData.checkoutPageUrl;

  if (!ppRes.ok || !checkoutUrl) {
    console.error('[PhonePe] Order creation failed:', ppData);
    return respond(400, { success: false, message: ppData.message || 'Failed to create order', error: ppData }, origin);
  }

  await dbPut(buildRecord({
    merchantOrderId,
    gateway:        'phonepe',
    phonePeOrderId: ppData.orderId || null,
    amount:         Number(amount),
    status:         'PENDING',
    templateName:   templateName  || null,
    customerName:   customerName  || null,
    customerPhone:  customerPhone || null,
    customerEmail:  customerEmail || null,
  }));

  return respond(200, {
    success:       true,
    message:       'Payment initiated',
    gateway:       'phonepe',
    transactionId: merchantOrderId,
    redirectUrl:   checkoutUrl,
  }, origin);
}

// ─── POST /api/payment/callback (PhonePe webhook) ────────────────────────────

export async function callback(body, headers, origin) {
  console.log('[PhonePe] Webhook received:', JSON.stringify(body));

  const authHeader  = headers['authorization'] || headers['Authorization'] || '';
  const bearerToken = authHeader.replace(/^O-Bearer\s+/i, '').trim();

  if (!bearerToken) {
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
    return respond(400, { success: false, message: 'Missing merchantOrderId' }, origin);
  }

  // Cross-verify with PhonePe — never trust the webhook payload alone
  const accessToken = await getAccessToken();
  const statusRes   = await fetch(`${BASE}/checkout/v2/order/${merchantOrderId}/status`, {
    headers: { 'Authorization': `O-Bearer ${accessToken}` },
  });
  const statusData = await statusRes.json();
  console.log('[PhonePe] Cross-verified status:', JSON.stringify(statusData));

  const status = mapState(statusData.state);
  const record = await dbGet(merchantOrderId) || {};

  await dbPut(buildRecord({
    ...record,
    merchantOrderId,
    gateway:        'phonepe',
    phonePeOrderId: statusData.orderId || payload?.orderId || record.phonePeOrderId,
    amount:         record.amount || (statusData.amount ? statusData.amount / 100 : 0),
    status,
    webhookType:    type,
  }, { createdAt: record.createdAt }));

  return respond(200, { success: true }, origin);
}

// ─── GET /api/payment/status/:transactionId ───────────────────────────────────

export async function status(transactionId, origin) {
  const accessToken = await getAccessToken();
  const ppRes       = await fetch(`${BASE}/checkout/v2/order/${transactionId}/status`, {
    headers: { 'Authorization': `O-Bearer ${accessToken}` },
  });
  const ppData = await ppRes.json();
  console.log('[PhonePe] Status check:', JSON.stringify(ppData));

  const localRecord = await dbGet(transactionId);

  if (!ppRes.ok) {
    return respond(200, {
      success:        false,
      paymentSuccess: false,
      transactionId,
      gateway:        'phonepe',
      status:         localRecord?.status || 'UNKNOWN',
      message:        ppData.message || 'Could not verify status',
    }, origin);
  }

  const txnStatus = mapState(ppData.state);
  const isSuccess = txnStatus === 'SUCCESS';
  const amountRs  = ppData.amount != null ? ppData.amount / 100 : localRecord?.amount;

  await dbPut(buildRecord({
    ...(localRecord || {}),
    merchantOrderId: transactionId,
    gateway:         'phonepe',
    status:          txnStatus,
    phonePeOrderId:  ppData.orderId || localRecord?.phonePeOrderId,
    amount:          amountRs,
  }, { createdAt: localRecord?.createdAt }));

  return respond(200, {
    success:              true,
    paymentSuccess:       isSuccess,
    transactionId,
    gateway:              'phonepe',
    phonepeTransactionId: ppData.orderId,
    amount:               amountRs,
    status:               txnStatus,
    message:              isSuccess ? 'Payment successful' : `Payment ${txnStatus.toLowerCase()}`,
  }, origin);
}

// ─── GET /api/health ──────────────────────────────────────────────────────────

export async function health(origin) {
  const [dynamoOk, tokenOk] = await Promise.all([
    dbHealthCheck(),
    getAccessToken().then(() => true).catch(() => false),
  ]);

  return respond(200, {
    status:      'ok',
    gateway:     'phonepe',
    timestamp:   new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    phonepeMode: (process.env.PHONEPE_API_BASE || '').includes('preprod') ? 'UAT/Sandbox' : 'Production',
    dynamoTable: process.env.PAYMENTS_TABLE || 'ShadiBiodataPayments',
    dynamoLocal: !!process.env.DYNAMODB_ENDPOINT,
    tokenCached: isCachedTokenValid(),
    dynamoOk,
    tokenOk,
  }, origin);
}
