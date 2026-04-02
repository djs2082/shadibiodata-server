/**
 * Razorpay route handlers.
 *
 * Razorpay flow differs from PhonePe:
 *   1. Backend creates an order → returns { orderId, amount, currency, keyId }
 *   2. Frontend opens Razorpay checkout modal using orderId
 *   3. User pays → frontend receives { razorpayPaymentId, razorpayOrderId, razorpaySignature }
 *   4. Frontend calls POST /api/payment/verify → backend verifies HMAC signature
 *   5. Razorpay also calls POST /api/payment/webhook (server-to-server)
 */

import { v4 as uuidv4 } from 'uuid';
import {
  dbGet,
  dbPut,
  dbHealthCheck,
  buildRecord,
} from '../../shared/dynamo.mjs';
import { respond } from '../../shared/http.mjs';
import { verifyPaymentSignature, verifyWebhookSignature } from './webhook.mjs';

const RZP_KEY_ID = process.env.RAZORPAY_KEY_ID;
const RZP_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET;
const RZP_BASE = 'https://api.razorpay.com/v1';

function razorpayAuth() {
  console.log(
    '[Razorpay] Using API Key ID:',
    RZP_KEY_ID,
    'and Secret:',
    RZP_KEY_SECRET
  );
  return (
    'Basic ' + Buffer.from(`${RZP_KEY_ID}:${RZP_KEY_SECRET}`).toString('base64')
  );
}

function mapRazorpayStatus(status) {
  switch ((status || '').toLowerCase()) {
    case 'paid':
      return 'SUCCESS';
    case 'created':
      return 'PENDING';
    case 'attempted':
      return 'PENDING';
    default:
      return 'FAILED';
  }
}

// ─── POST /api/payment/initiate ───────────────────────────────────────────────

export async function initiate(body, origin) {
  const { amount, customerName, customerPhone, customerEmail, templateName } =
    body;

  if (!amount || Number(amount) < 1) {
    return respond(400, { success: false, message: 'Invalid amount' }, origin);
  }

  const merchantOrderId =
    'ORD_RZP_' + uuidv4().replace(/-/g, '').substring(0, 18).toUpperCase();

  const orderPayload = {
    amount: Math.round(Number(amount) * 100), // rupees → paise
    currency: 'INR',
    receipt: merchantOrderId,
    notes: {
      templateName: templateName || '',
      customerName: customerName || '',
      customerPhone: customerPhone || '',
      customerEmail: customerEmail || '',
      source: 'shadibiodata.com',
    },
  };

  console.log(
    '[Razorpay] Creating order with payload:',
    JSON.stringify(orderPayload)
  );
  const rzpRes = await fetch(`${RZP_BASE}/orders`, {
    method: 'POST',
    headers: {
      Authorization: razorpayAuth(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(orderPayload),
  });

  console.log('[Razorpay] Creating order with payload:', razorpayAuth());
  const rzpData = await rzpRes.json();
  console.log('[Razorpay] Create order:', JSON.stringify(rzpData));

  if (!rzpRes.ok || !rzpData.id) {
    console.error('[Razorpay] Order creation failed:', rzpData);
    return respond(
      400,
      {
        success: false,
        message: rzpData.error?.description || 'Failed to create order',
        error: rzpData,
      },
      origin
    );
  }

  await dbPut(
    buildRecord({
      merchantOrderId,
      gateway: 'razorpay',
      razorpayOrderId: rzpData.id,
      amount: Number(amount),
      status: 'PENDING',
      templateName: templateName || null,
      customerName: customerName || null,
      customerPhone: customerPhone || null,
      customerEmail: customerEmail || null,
    })
  );

  return respond(
    200,
    {
      success: true,
      message: 'Order created',
      gateway: 'razorpay',
      transactionId: merchantOrderId, // your internal ID
      razorpayOrderId: rzpData.id, // pass this to Razorpay checkout
      amount: Number(amount),
      currency: 'INR',
      keyId: RZP_KEY_ID, // frontend needs this to open checkout
    },
    origin
  );
}

// ─── POST /api/payment/verify ─────────────────────────────────────────────────
// Called by frontend after user completes payment on Razorpay checkout.

export async function verify(body, origin) {
  const {
    transactionId,
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
  } = body;

  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return respond(
      400,
      {
        success: false,
        message:
          'Missing razorpayOrderId, razorpayPaymentId, or razorpaySignature',
      },
      origin
    );
  }

  const signatureValid = verifyPaymentSignature({
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
  });

  if (!signatureValid) {
    console.warn(
      '[Razorpay] Invalid payment signature for order:',
      razorpayOrderId
    );
    return respond(
      400,
      { success: false, message: 'Invalid payment signature' },
      origin
    );
  }

  // Signature is valid — fetch payment details from Razorpay to confirm
  const rzpRes = await fetch(`${RZP_BASE}/payments/${razorpayPaymentId}`, {
    headers: { Authorization: razorpayAuth() },
  });
  const rzpData = await rzpRes.json();
  console.log('[Razorpay] Payment details:', JSON.stringify(rzpData));

  const txnStatus =
    rzpData.status === 'captured' || rzpData.status === 'authorized'
      ? 'SUCCESS'
      : 'FAILED';
  const amountRs = rzpData.amount ? rzpData.amount / 100 : null;

  // Update DynamoDB record
  const record = (transactionId ? await dbGet(transactionId) : null) || {};
  await dbPut(
    buildRecord(
      {
        ...record,
        merchantOrderId:
          transactionId || record.merchantOrderId || razorpayOrderId,
        gateway: 'razorpay',
        razorpayOrderId,
        razorpayPaymentId,
        amount: amountRs || record.amount,
        status: txnStatus,
      },
      { createdAt: record.createdAt }
    )
  );

  return respond(
    200,
    {
      success: true,
      paymentSuccess: txnStatus === 'SUCCESS',
      gateway: 'razorpay',
      transactionId: transactionId || razorpayOrderId,
      razorpayOrderId,
      razorpayPaymentId,
      amount: amountRs,
      status: txnStatus,
      message:
        txnStatus === 'SUCCESS'
          ? 'Payment verified successfully'
          : 'Payment verification failed',
    },
    origin
  );
}

// ─── POST /api/payment/webhook (Razorpay server-to-server) ───────────────────

export async function webhook(body, rawBody, headers, origin) {
  console.log('[Razorpay] Webhook received:', JSON.stringify(body));

  const signature =
    headers['x-razorpay-signature'] || headers['X-Razorpay-Signature'] || '';

  if (!signature) {
    return respond(
      401,
      { success: false, message: 'Missing X-Razorpay-Signature' },
      origin
    );
  }

  const signatureValid = verifyWebhookSignature(rawBody, signature);
  if (!signatureValid) {
    console.warn('[Razorpay] Webhook signature verification failed');
    return respond(
      401,
      { success: false, message: 'Invalid webhook signature' },
      origin
    );
  }

  const { event, payload } = body;
  const rzpPayment = payload?.payment?.entity;
  const rzpOrder = payload?.order?.entity;

  const razorpayOrderId = rzpPayment?.order_id || rzpOrder?.id;
  const razorpayPaymentId = rzpPayment?.id;

  if (!razorpayOrderId) {
    return respond(
      400,
      { success: false, message: 'Missing order ID in webhook payload' },
      origin
    );
  }

  // Map webhook event → internal status
  let txnStatus = 'PENDING';
  if (event === 'payment.captured') txnStatus = 'SUCCESS';
  if (event === 'payment.failed') txnStatus = 'FAILED';
  if (event === 'order.paid') txnStatus = 'SUCCESS';

  // Find existing record by razorpayOrderId (receipt = merchantOrderId)
  const merchantOrderId =
    rzpOrder?.receipt || rzpPayment?.description || razorpayOrderId;
  const record = (await dbGet(merchantOrderId)) || {};

  await dbPut(
    buildRecord(
      {
        ...record,
        merchantOrderId,
        gateway: 'razorpay',
        razorpayOrderId,
        razorpayPaymentId: razorpayPaymentId || record.razorpayPaymentId,
        amount: rzpPayment?.amount ? rzpPayment.amount / 100 : record.amount,
        status: txnStatus,
        webhookEvent: event,
      },
      { createdAt: record.createdAt }
    )
  );

  return respond(200, { success: true }, origin);
}

// ─── GET /api/payment/status/:transactionId ───────────────────────────────────

export async function status(transactionId, origin) {
  const localRecord = await dbGet(transactionId);

  if (!localRecord) {
    return respond(
      404,
      { success: false, message: 'Transaction not found' },
      origin
    );
  }

  // If we have a razorpayOrderId, fetch live status from Razorpay
  if (localRecord.razorpayOrderId) {
    const rzpRes = await fetch(
      `${RZP_BASE}/orders/${localRecord.razorpayOrderId}`,
      {
        headers: { Authorization: razorpayAuth() },
      }
    );
    const rzpData = await rzpRes.json();
    console.log('[Razorpay] Order status:', JSON.stringify(rzpData));

    if (rzpRes.ok) {
      const txnStatus = mapRazorpayStatus(rzpData.status);
      const isSuccess = txnStatus === 'SUCCESS';

      await dbPut(
        buildRecord(
          {
            ...localRecord,
            status: txnStatus,
          },
          { createdAt: localRecord.createdAt }
        )
      );

      return respond(
        200,
        {
          success: true,
          paymentSuccess: isSuccess,
          gateway: 'razorpay',
          transactionId,
          razorpayOrderId: localRecord.razorpayOrderId,
          amount: localRecord.amount,
          status: txnStatus,
          message: isSuccess
            ? 'Payment successful'
            : `Payment ${txnStatus.toLowerCase()}`,
        },
        origin
      );
    }
  }

  // Fallback to local record
  return respond(
    200,
    {
      success: true,
      paymentSuccess: localRecord.status === 'SUCCESS',
      gateway: 'razorpay',
      transactionId,
      amount: localRecord.amount,
      status: localRecord.status,
      message:
        localRecord.status === 'SUCCESS'
          ? 'Payment successful'
          : `Payment ${(localRecord.status || '').toLowerCase()}`,
    },
    origin
  );
}

// ─── GET /api/health ──────────────────────────────────────────────────────────

export async function health(origin) {
  const dynamoOk = await dbHealthCheck();

  let razorpayOk = false;
  try {
    const res = await fetch(`${RZP_BASE}/orders?count=1`, {
      headers: { Authorization: razorpayAuth() },
    });
    razorpayOk = res.ok;
  } catch {}

  return respond(
    200,
    {
      status: 'ok',
      gateway: 'razorpay',
      timestamp: new Date().toISOString(),
      environment: process.env.NODE_ENV || 'development',
      razorpayMode: RZP_BASE.includes('api.razorpay.com')
        ? 'Production'
        : 'Unknown',
      dynamoTable: process.env.PAYMENTS_TABLE || 'ShadiBiodataPayments',
      dynamoLocal: !!process.env.DYNAMODB_ENDPOINT,
      dynamoOk,
      razorpayOk,
    },
    origin
  );
}
