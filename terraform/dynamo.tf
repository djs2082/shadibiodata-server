# ─── Shared DynamoDB table ────────────────────────────────────────────────────
# Both PhonePe and Razorpay Lambdas write to this same table.
# Records are distinguished by the `gateway` attribute ("phonepe" | "razorpay").

resource "aws_dynamodb_table" "payments" {
  name         = var.dynamo_table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "merchantOrderId"

  attribute {
    name = "merchantOrderId"
    type = "S"
  }

  # Auto-delete records after 90 days (set via `ttl` field in Lambda code)
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  # Restore to any second within the last 35 days
  point_in_time_recovery {
    enabled = true
  }

  tags = merge(local.tags, { Name = var.dynamo_table_name })
}
