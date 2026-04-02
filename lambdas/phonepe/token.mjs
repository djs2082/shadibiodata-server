/**
 * PhonePe OAuth2 token management.
 * Tokens are cached in-process (warm Lambda instance) and refreshed 60s before expiry.
 */

const PHONEPE_BASE = process.env.PHONEPE_API_BASE || 'https://api-preprod.phonepe.com/apis/pg-sandbox';

let tokenCache = { accessToken: null, expiresAt: 0 };

export async function getAccessToken() {
  const now = Date.now();
  if (tokenCache.accessToken && tokenCache.expiresAt > now + 60_000) {
    return tokenCache.accessToken;
  }

  const response = await fetch(`${PHONEPE_BASE}/v1/oauth/token`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type:     'client_credentials',
      client_id:      process.env.PHONEPE_CLIENT_ID,
      client_secret:  process.env.PHONEPE_CLIENT_SECRET,
      client_version: process.env.PHONEPE_CLIENT_VERSION || '1',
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

export async function verifyWebhookToken(bearerToken) {
  try {
    const response = await fetch(`${PHONEPE_BASE}/v1/oauth/token/introspect`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token:         bearerToken,
        client_id:     process.env.PHONEPE_CLIENT_ID,
        client_secret: process.env.PHONEPE_CLIENT_SECRET,
      }),
    });
    const data = await response.json();
    return data.active === true;
  } catch (err) {
    console.error('[PhonePe] Webhook token introspect error:', err.message);
    return false;
  }
}

export function isCachedTokenValid() {
  return !!(tokenCache.accessToken && tokenCache.expiresAt > Date.now() + 60_000);
}
