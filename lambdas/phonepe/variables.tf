variable "aws_region" {
  description = "AWS region to deploy into"
  type        = string
  default     = "ap-south-1"
}

variable "node_env" {
  description = "NODE_ENV value for the Lambda function"
  type        = string
  default     = "production"
}

variable "frontend_url" {
  description = "Allowed CORS origin"
  type        = string
  default     = "https://shadibiodata.com"
}

variable "redirect_url" {
  description = "URL to redirect user after payment"
  type        = string
  default     = "https://shadibiodata.com/payment-status"
}

variable "dynamo_table_name" {
  description = "Shared DynamoDB table name — get from: cd ../../terraform && terraform output dynamo_table_name"
  type        = string
  default     = "ShadiBiodataPayments"
}

variable "lambda_role_arn" {
  description = "Shared IAM role ARN — get from: cd ../../terraform && terraform output lambda_role_arn"
  type        = string
}

variable "lambda_zip" {
  description = "Path to PhonePe Lambda zip (built by: npm run build:phonepe from server/)"
  type        = string
  default     = "../../dist/phonepe-lambda.zip"
}

# ─── PhonePe credentials ──────────────────────────────────────────────────────

variable "phonepe_client_id" {
  description = "PhonePe OAuth2 Client ID"
  type        = string
  sensitive   = true
}

variable "phonepe_client_secret" {
  description = "PhonePe OAuth2 Client Secret"
  type        = string
  sensitive   = true
}

variable "phonepe_client_version" {
  description = "PhonePe client version"
  type        = string
  default     = "1"
}

variable "phonepe_api_base" {
  description = "PhonePe API base URL (sandbox or production)"
  type        = string
  default     = "https://api-preprod.phonepe.com/apis/pg-sandbox"
}

# ─── Tags ─────────────────────────────────────────────────────────────────────

variable "tags" {
  description = "Additional tags applied to all resources"
  type        = map(string)
  default     = {}
}
