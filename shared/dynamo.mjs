/**
 * Shared DynamoDB client used by all payment gateway Lambdas.
 *
 * Local:      Set DYNAMODB_ENDPOINT=http://localhost:8000
 * Production: Leave DYNAMODB_ENDPOINT unset — Lambda IAM role handles auth.
 */

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';

const client = new DynamoDBClient(
  process.env.DYNAMODB_ENDPOINT
    ? {
        endpoint:    process.env.DYNAMODB_ENDPOINT,
        region:      'local',
        credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
      }
    : {}  // In Lambda: uses IAM role + AWS_REGION automatically
);

export const dynamo = DynamoDBDocumentClient.from(client);
export const TABLE  = process.env.PAYMENTS_TABLE || 'ShadiBiodataPayments';

/** Fetch a payment record by merchantOrderId. Returns null if not found. */
export async function dbGet(merchantOrderId) {
  const { Item } = await dynamo.send(
    new GetCommand({ TableName: TABLE, Key: { merchantOrderId } })
  );
  return Item || null;
}

/** Save or overwrite a payment record. */
export async function dbPut(record) {
  await dynamo.send(new PutCommand({ TableName: TABLE, Item: record }));
}

/** Returns true if DynamoDB is reachable (used in health checks). */
export async function dbHealthCheck() {
  try {
    await dbGet('__health_check__');
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds a standard DynamoDB payment record.
 * Both PhonePe and Razorpay use this shape — gateway-specific fields are spread in.
 */
export function buildRecord(base, extra = {}) {
  return {
    // 90-day TTL — auto-deletes in production AWS DynamoDB
    ttl: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 90,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...base,
    ...extra,
  };
}
