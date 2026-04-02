import express from 'express';
import cors from 'cors';
import { v4 as uuidv4 } from 'uuid';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// ─── Config ────────────────────────────────────────────────────────────────────

const PHONEPE = {
  clientId:      process.env.PHONEPE_CLIENT_ID,
  clientSecret:  process.env.PHONEPE_CLIENT_SECRET,
  clientVersion: process.env.PHONEPE_CLIENT_VERSION || '1',
  baseUrl:       process.env.PHONEPE_API_BASE || 'https://api-preprod.phonepe.com/apis/pg-sandbox',
  redirectUrl:   process.env.REDIRECT_URL    || 'http://localhost:5173/payment-status',
  callbackUrl:   process.env.CALLBACK_URL    || 'http://localhost:5000/api/payment/callback',
};

if (!PHONEPE.clientId || !PHONEPE.clientSecret) {
  console.error('❌  PHONEPE_CLIENT_ID and PHONEPE_CLIENT_SECRET must be set in .env');
  process.exit(1);
}

// ─── Middleware ─────────────────────────────────────────────────────────────────

// Support comma-separated list of allowed origins, e.g. "http://localhost:3000,http://localhost:5173"
const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:3000,http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (e.g. curl, Postman) and any listed origin
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`CORS: origin ${origin} not allowed`));
    }
  },
  credentials: true,
}));
app.use(express.json());

// ─── In-memory payment store (replace with a DB in production) ──────────────────

const paymentStore = new Map();

// ─── OAuth2 token cache ─────────────────────────────────────────────────────────

let tokenCache = { accessToken: null, expiresAt: 0 };

/**
 * Fetch a fresh OAuth2 access token from PhonePe, or return the cached one.
 * Token is refreshed 60 s before it expires.
 */
async function getAccessToken() {
  const now = Date.now();
  if (tokenCache.accessToken && tokenCache.expiresAt > now + 60_000) {
    return tokenCache.accessToken;
  }

  const response = await fetch(`${PHONEPE.baseUrl}/v1/oauth/token`, {
    method: 'POST',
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

  console.log(`[PhonePe] Access token refreshed. Expires in ${data.expires_in}s`);
  return tokenCache.accessToken;
}

/**
 * Verify a webhook Authorization bearer token via PhonePe introspect endpoint.
 */
async function verifyWebhookToken(bearerToken) {
  try {
    const response = await fetch(`${PHONEPE.baseUrl}/v1/oauth/token/introspect`, {
      method: 'POST',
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

// ─── Helper: map PhonePe v2 order state → internal status ──────────────────────

function mapState(state) {
  switch ((state || '').toUpperCase()) {
    case 'COMPLETED': return 'SUCCESS';
    case 'PENDING':   return 'PENDING';
    case 'FAILED':    return 'FAILED';
    case 'CANCELLED': return 'FAILED';
    default:          return state || 'UNKNOWN';
  }
}

// ─── Routes ─────────────────────────────────────────────────────────────────────

/**
 * POST /api/payment/initiate
 * Creates a PhonePe v2 checkout order and returns the redirect URL.
 * Body: { amount, customerName?, customerPhone?, customerEmail?, templateName? }
 */
app.post('/api/payment/initiate', async (req, res) => {
  try {
    const { amount, customerName, customerPhone, customerEmail, templateName } = req.body;

    if (!amount || Number(amount) < 1) {
      return res.status(400).json({ success: false, message: 'Invalid amount' });
    }

    const merchantOrderId = 'ORD_' + uuidv4().replace(/-/g, '').substring(0, 24).toUpperCase();
    const accessToken = await getAccessToken();

    const orderPayload = {
      merchantOrderId,
      amount: Math.round(Number(amount) * 100), // rupees to paise
      expireAfter: 1200, // 20 minutes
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

    const ppRes = await fetch(`${PHONEPE.baseUrl}/checkout/v2/pay`, {
      method: 'POST',
      headers: {
        'Authorization': `O-Bearer ${accessToken}`,
        'Content-Type':  'application/json',
      },
      body: JSON.stringify(orderPayload),
    });

    const ppData = await ppRes.json();
    console.log('[PhonePe] Create order response:', JSON.stringify(ppData));

    const checkoutUrl = ppData.redirectUrl || ppData.checkoutPageUrl;

    if (!ppRes.ok || !checkoutUrl) {
      console.error('[PhonePe] Order creation failed:', ppData);
      return res.status(400).json({
        success: false,
        message: ppData.message || 'Failed to create payment order',
        error:   ppData,
      });
    }

    paymentStore.set(merchantOrderId, {
      merchantOrderId,
      phonePeOrderId: ppData.orderId || null,
      amount:         Number(amount),
      status:         'PENDING',
      customerName:   customerName  || null,
      customerPhone:  customerPhone || null,
      customerEmail:  customerEmail || null,
      templateName:   templateName  || null,
      createdAt: new Date().toISOString(),
    });

    return res.json({
      success:       true,
      message:       'Payment initiated',
      transactionId: merchantOrderId,
      redirectUrl:   checkoutUrl,
    });
  } catch (err) {
    console.error('[PhonePe] Initiate error:', err);
    return res.status(500).json({ success: false, message: 'Internal server error', error: err.message });
  }
});

/**
 * POST /api/payment/callback
 * PhonePe server-to-server webhook called after payment completes.
 * Header: Authorization: O-Bearer <token>
 * Body:   { type: "CHECKOUT_ORDER_COMPLETED", payload: { merchantOrderId, orderId, state, amount } }
 */
app.post('/api/payment/callback', async (req, res) => {
  try {
    console.log('[PhonePe] Webhook received. Body:', JSON.stringify(req.body));

    const authHeader  = req.headers['authorization'] || '';
    const bearerToken = authHeader.replace(/^O-Bearer\s+/i, '').trim();

    if (!bearerToken) {
      console.warn('[PhonePe] Webhook: missing Authorization header');
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const tokenValid = await verifyWebhookToken(bearerToken);
    if (!tokenValid) {
      console.warn('[PhonePe] Webhook: token verification failed');
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const { type, payload } = req.body;
    const merchantOrderId = payload?.merchantOrderId;

    if (!merchantOrderId) {
      return res.status(400).json({ success: false, message: 'Missing merchantOrderId in payload' });
    }

    // Cross-verify with PhonePe status API (source of truth)
    const accessToken = await getAccessToken();
    const statusRes = await fetch(
      `${PHONEPE.baseUrl}/checkout/v2/order/${merchantOrderId}/status`,
      { headers: { 'Authorization': `O-Bearer ${accessToken}` } }
    );
    const statusData = await statusRes.json();
    console.log('[PhonePe] Status (from callback):', JSON.stringify(statusData));

    const status = mapState(statusData.state);
    const record = paymentStore.get(merchantOrderId) || {};

    paymentStore.set(merchantOrderId, {
      ...record,
      merchantOrderId,
      phonePeOrderId: statusData.orderId || payload?.orderId || record.phonePeOrderId,
      amount:         record.amount || (statusData.amount ? statusData.amount / 100 : 0),
      status,
      webhookType:    type,
      updatedAt:      new Date().toISOString(),
      createdAt:      record.createdAt || new Date().toISOString(),
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('[PhonePe] Callback error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * GET /api/payment/status/:transactionId
 * Check payment status — live PhonePe API + local store fallback.
 */
app.get('/api/payment/status/:transactionId', async (req, res) => {
  try {
    const { transactionId } = req.params;
    const localRecord = paymentStore.get(transactionId);

    const accessToken = await getAccessToken();
    const ppRes = await fetch(
      `${PHONEPE.baseUrl}/checkout/v2/order/${transactionId}/status`,
      { headers: { 'Authorization': `O-Bearer ${accessToken}` } }
    );
    const ppData = await ppRes.json();
    console.log('[PhonePe] Status check response:', JSON.stringify(ppData));

    if (!ppRes.ok) {
      // Fall back to local record if PhonePe API is temporarily unavailable
      return res.json({
        success:              false,
        paymentSuccess:       false,
        transactionId,
        phonepeTransactionId: localRecord?.phonePeOrderId || null,
        amount:               localRecord?.amount,
        status:               localRecord?.status || 'UNKNOWN',
        message:              ppData.message || 'Could not verify payment status',
      });
    }

    const status    = mapState(ppData.state);
    const isSuccess = status === 'SUCCESS';
    const amountRs  = ppData.amount != null ? ppData.amount / 100 : localRecord?.amount;

    // Sync local store
    paymentStore.set(transactionId, {
      ...(localRecord || {}),
      merchantOrderId: transactionId,
      status,
      phonePeOrderId:  ppData.orderId || localRecord?.phonePeOrderId,
      amount:          amountRs,
      updatedAt:       new Date().toISOString(),
      createdAt:       localRecord?.createdAt || new Date().toISOString(),
    });

    return res.json({
      success:              true,
      paymentSuccess:       isSuccess,
      transactionId,
      phonepeTransactionId: ppData.orderId,
      amount:               amountRs,
      status,
      message:              isSuccess
        ? 'Payment successful'
        : `Payment ${status.toLowerCase()}`,
    });
  } catch (err) {
    console.error('[PhonePe] Status check error:', err);
    return res.status(500).json({
      success:        false,
      paymentSuccess: false,
      transactionId:  req.params.transactionId,
      status:         'ERROR',
      message:        'Failed to check payment status',
      error:          err.message,
    });
  }
});

/**
 * GET /api/health
 */
app.get('/api/health', async (_req, res) => {
  let tokenOk = false;
  try { await getAccessToken(); tokenOk = true; } catch (_) {}
  res.json({
    status:      'ok',
    timestamp:   new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    phonepeMode: PHONEPE.baseUrl.includes('preprod') ? 'UAT/Sandbox' : 'Production',
    tokenCached: tokenOk,
  });
});

// ─── Start ──────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  const mode = PHONEPE.baseUrl.includes('preprod') ? 'UAT / Sandbox' : 'Production';
  console.log(`
╔═══════════════════════════════════════════════════════════╗
║   Shadi Biodata — Payment Server  (PhonePe v2 OAuth2)    ║
╠═══════════════════════════════════════════════════════════╣
║  URL  : http://localhost:${PORT}                              ║
║  Mode : ${mode.padEnd(49)}║
╚═══════════════════════════════════════════════════════════╝
`);
});
