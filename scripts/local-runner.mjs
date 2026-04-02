#!/usr/bin/env node
/**
 * Local Lambda runner — simulates API Gateway so you can test either gateway
 * with curl or Postman without deploying to AWS.
 *
 * Usage:
 *   GATEWAY=phonepe  node --env-file=lambdas/phonepe/.env.local  scripts/local-runner.mjs
 *   GATEWAY=razorpay node --env-file=lambdas/razorpay/.env.local scripts/local-runner.mjs
 *
 * Or use the npm scripts:
 *   npm run dev:phonepe
 *   npm run dev:razorpay
 */

import http from 'http';

const GATEWAY = process.env.GATEWAY;
if (!GATEWAY || !['phonepe', 'razorpay'].includes(GATEWAY)) {
  console.error('Set GATEWAY=phonepe or GATEWAY=razorpay');
  process.exit(1);
}

const PORT = process.env.LOCAL_PORT || (GATEWAY === 'phonepe' ? 5001 : 5002);

// Dynamically import the correct gateway handler
const { handler } = await import(`../lambdas/${GATEWAY}/lambda.mjs`);

const STATUS_PATH_RE = /\/api\/payment\/status\/([^/?]+)/;

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const rawBody = Buffer.concat(chunks).toString();

  const url     = new URL(req.url, `http://localhost:${PORT}`);
  const path    = url.pathname;
  const match   = path.match(STATUS_PATH_RE);

  const event = {
    httpMethod:            req.method,
    path,
    rawPath:               path,
    headers:               req.headers,
    queryStringParameters: Object.fromEntries(url.searchParams),
    pathParameters:        match ? { transactionId: match[1] } : null,
    body:                  rawBody || null,
    isBase64Encoded:       false,
  };

  console.log(`\n→ [${GATEWAY}] ${req.method} ${req.url}`);
  if (rawBody) {
    try { console.log('  Body:', JSON.stringify(JSON.parse(rawBody), null, 2)); }
    catch { console.log('  Body:', rawBody); }
  }

  try {
    const result = await handler(event);
    Object.entries(result.headers || {}).forEach(([k, v]) => res.setHeader(k, v));
    res.writeHead(result.statusCode);
    res.end(result.body || '');
    console.log(`← ${result.statusCode}`);
  } catch (err) {
    console.error('  Error:', err.message);
    res.writeHead(500);
    res.end(JSON.stringify({ success: false, error: err.message }));
  }
});

server.listen(PORT, () => {
  const gw = GATEWAY.toUpperCase();
  console.log(`
╔══════════════════════════════════════════════════════════╗
║  Local Lambda Runner — ${gw.padEnd(36)}║
╠══════════════════════════════════════════════════════════╣
║  URL      : http://localhost:${String(PORT).padEnd(29)}║
║  DynamoDB : ${(process.env.DYNAMODB_ENDPOINT || 'AWS (production)').padEnd(44)}║
╚══════════════════════════════════════════════════════════╝`);

  if (GATEWAY === 'phonepe') {
    console.log(`
  POST  http://localhost:${PORT}/api/payment/initiate
  POST  http://localhost:${PORT}/api/payment/callback
  GET   http://localhost:${PORT}/api/payment/status/:id
  GET   http://localhost:${PORT}/api/health`);
  } else {
    console.log(`
  POST  http://localhost:${PORT}/api/payment/initiate
  POST  http://localhost:${PORT}/api/payment/verify
  POST  http://localhost:${PORT}/api/payment/webhook
  GET   http://localhost:${PORT}/api/payment/status/:id
  GET   http://localhost:${PORT}/api/health`);
  }
  console.log('');
});
