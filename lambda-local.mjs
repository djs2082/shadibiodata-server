/**
 * Local Lambda test runner — simulates API Gateway events.
 * Run with: npm run lambda:dev
 *
 * This starts a simple HTTP server on port 5001 that wraps
 * the Lambda handler, so you can test it with curl or Postman
 * exactly as you would in production.
 */

import http from 'http';
import { handler } from './lambda.js';

const PORT = process.env.LOCAL_PORT || 5001;

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const rawBody = Buffer.concat(chunks).toString();

  // Build an API Gateway-style event
  const event = {
    httpMethod:      req.method,
    path:            req.url.split('?')[0],
    rawPath:         req.url.split('?')[0],
    headers:         req.headers,
    queryStringParameters: Object.fromEntries(new URL(req.url, 'http://x').searchParams),
    pathParameters:  extractPathParams(req.url),
    body:            rawBody || null,
    isBase64Encoded: false,
  };

  console.log(`\n→ ${req.method} ${req.url}`);
  if (rawBody) {
    try { console.log('  Body:', JSON.stringify(JSON.parse(rawBody), null, 2)); }
    catch (_) { console.log('  Body:', rawBody); }
  }

  try {
    const result = await handler(event);
    console.log(`← ${result.statusCode}`);

    Object.entries(result.headers || {}).forEach(([k, v]) => res.setHeader(k, v));
    res.writeHead(result.statusCode);
    res.end(result.body || '');
  } catch (err) {
    console.error('Lambda error:', err);
    res.writeHead(500);
    res.end(JSON.stringify({ success: false, error: err.message }));
  }
});

function extractPathParams(url) {
  const path = url.split('?')[0];
  const match = path.match(/\/api\/payment\/status\/([^/?]+)/);
  if (match) return { transactionId: match[1] };
  return null;
}

server.listen(PORT, () => {
  console.log(`
╔═══════════════════════════════════════════════════════╗
║   Lambda Local Runner — DynamoDB Local               ║
╠═══════════════════════════════════════════════════════╣
║  URL      : http://localhost:${PORT}                      ║
║  DynamoDB : ${process.env.DYNAMODB_ENDPOINT || 'AWS (production)'.padEnd(42)}║
╚═══════════════════════════════════════════════════════╝

Endpoints:
  GET  http://localhost:${PORT}/api/health
  POST http://localhost:${PORT}/api/payment/initiate
  POST http://localhost:${PORT}/api/payment/callback
  GET  http://localhost:${PORT}/api/payment/status/:id
`);
});
