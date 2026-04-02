output "api_url" {
  description = "PhonePe API Gateway base URL"
  value       = aws_apigatewayv2_api.phonepe.api_endpoint
}

output "endpoints" {
  description = "All PhonePe API endpoints"
  value = {
    initiate = "${aws_apigatewayv2_api.phonepe.api_endpoint}/api/payment/initiate"
    callback = "${aws_apigatewayv2_api.phonepe.api_endpoint}/api/payment/callback"
    status   = "${aws_apigatewayv2_api.phonepe.api_endpoint}/api/payment/status/{transactionId}"
    health   = "${aws_apigatewayv2_api.phonepe.api_endpoint}/api/health"
  }
}

output "lambda_function_name" {
  description = "PhonePe Lambda function name"
  value       = aws_lambda_function.phonepe.function_name
}

output "lambda_arn" {
  description = "PhonePe Lambda ARN"
  value       = aws_lambda_function.phonepe.arn
}
