variable "aws_region" {
  description = "AWS region to deploy into"
  type        = string
  default     = "ap-south-1"
}

variable "node_env" {
  description = "NODE_ENV value for Lambda functions"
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
  description = "Shared DynamoDB table name for all payment records"
  type        = string
  default     = "ShadiBiodataPayments"
}

# ─── Tags ─────────────────────────────────────────────────────────────────────

variable "tags" {
  description = "Additional tags applied to all resources"
  type        = map(string)
  default     = {}
}
