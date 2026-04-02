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
  description = "Path to Razorpay Lambda zip (built by: npm run build:razorpay from server/)"
  type        = string
  default     = "../../dist/razorpay-lambda.zip"
}

# ─── Razorpay credentials ─────────────────────────────────────────────────────

variable "razorpay_key_id" {
  description = "Razorpay Key ID (rzp_test_... or rzp_live_...)"
  type        = string
  sensitive   = true
}

variable "razorpay_key_secret" {
  description = "Razorpay Key Secret"
  type        = string
  sensitive   = true
}

variable "razorpay_webhook_secret" {
  description = "Razorpay Webhook Secret (set in Razorpay Dashboard → Webhooks)"
  type        = string
  sensitive   = true
}

# ─── Tags ─────────────────────────────────────────────────────────────────────

variable "tags" {
  description = "Additional tags applied to all resources"
  type        = map(string)
  default     = {}
}
