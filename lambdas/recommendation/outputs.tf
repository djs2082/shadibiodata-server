##############################################
# API GATEWAY OUTPUTS
##############################################

output "api_id" {
  description = "API Gateway ID"
  value       = aws_apigatewayv2_api.api.id
}

output "api_endpoint" {
  description = "Base API Gateway endpoint"
  value       = aws_apigatewayv2_api.api.api_endpoint
}

output "full_api_url" {
  description = "Full API URL including /analyze route"
  value       = "${aws_apigatewayv2_api.api.api_endpoint}/analyze"
}

##############################################
# LAMBDA OUTPUTS
##############################################

output "lambda_function_name" {
  description = "Lambda function name"
  value       = aws_lambda_function.lambda.function_name
}

output "lambda_arn" {
  description = "Lambda ARN"
  value       = aws_lambda_function.lambda.arn
}

##############################################
# DEBUG / USEFUL OUTPUTS
##############################################

output "region" {
  description = "AWS region"
  value       = var.region
}

output "invoke_example_curl" {
  description = "Example curl command to test API"
  value = <<EOT
curl -X POST ${aws_apigatewayv2_api.api.api_endpoint}/analyze \
  -H "Content-Type: application/json" \
  -d '{
    "full_name": "Dilip Joshi",
    "gotra": "Kashyap",
    "caste": "Brahmin"
  }'
EOT
}