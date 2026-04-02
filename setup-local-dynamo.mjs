/**
 * Run this once to create the DynamoDB table locally.
 * Usage: node setup-local-dynamo.mjs
 *
 * Requires local DynamoDB running on port 8000.
 * Start it with: docker run -p 8000:8000 amazon/dynamodb-local
 */

import { DynamoDBClient, CreateTableCommand, ListTablesCommand, DescribeTableCommand } from '@aws-sdk/client-dynamodb';

const client = new DynamoDBClient({
  endpoint:    'http://localhost:8000',
  region:      'local',
  credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
});

const TABLE = process.env.PAYMENTS_TABLE || 'ShadiBiodataPayments';

async function setup() {
  console.log(`\nSetting up local DynamoDB table: "${TABLE}"\n`);

  // Check if table already exists
  try {
    const { TableNames } = await client.send(new ListTablesCommand({}));
    if (TableNames.includes(TABLE)) {
      const { Table } = await client.send(new DescribeTableCommand({ TableName: TABLE }));
      console.log(`✅  Table "${TABLE}" already exists. Status: ${Table.TableStatus}`);
      console.log(`    Items: ${Table.ItemCount ?? 0}`);
      return;
    }
  } catch (err) {
    console.error('❌  Cannot connect to local DynamoDB. Is it running on port 8000?\n');
    console.error('    Start it with: docker run -p 8000:8000 amazon/dynamodb-local\n');
    process.exit(1);
  }

  // Create the table
  await client.send(new CreateTableCommand({
    TableName:            TABLE,
    BillingMode:          'PAY_PER_REQUEST',   // no capacity planning needed
    AttributeDefinitions: [
      { AttributeName: 'merchantOrderId', AttributeType: 'S' },
    ],
    KeySchema: [
      { AttributeName: 'merchantOrderId', KeyType: 'HASH' },
    ],
    // TTL attribute — items auto-delete after 90 days in production AWS
    // (TTL is ignored by local DynamoDB but the attribute is still stored)
  }));

  console.log(`✅  Table "${TABLE}" created successfully.\n`);
  console.log('Table schema:');
  console.log('  Partition key : merchantOrderId (String)');
  console.log('  Billing mode  : PAY_PER_REQUEST (on-demand)');
  console.log('  TTL attribute : ttl (enable this in AWS Console for production)');
  console.log('\nYou can now start the Lambda locally.');
}

setup().catch((err) => {
  console.error('Setup failed:', err.message);
  process.exit(1);
});
