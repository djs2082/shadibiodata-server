output "dynamo_table_name" {
  description = "Shared DynamoDB table name (pass as var.dynamo_table_name to each lambda terraform)"
  value       = aws_dynamodb_table.payments.name
}

output "dynamo_table_arn" {
  description = "Shared DynamoDB table ARN"
  value       = aws_dynamodb_table.payments.arn
}

output "lambda_role_arn" {
  description = "Shared IAM role ARN (pass as var.lambda_role_arn to each lambda terraform)"
  value       = aws_iam_role.lambda.arn
}
