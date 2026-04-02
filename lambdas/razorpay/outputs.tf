output "api_url" {
  description = "Razorpay API Gateway base URL"
  value       = aws_apigatewayv2_api.razorpay.api_endpoint
}

output "endpoints" {
  description = "All Razorpay API endpoints"
  value = {
    initiate = "${aws_apigatewayv2_api.razorpay.api_endpoint}/api/payment/initiate"
    verify   = "${aws_apigatewayv2_api.razorpay.api_endpoint}/api/payment/verify"
    webhook  = "${aws_apigatewayv2_api.razorpay.api_endpoint}/api/payment/webhook"
    status   = "${aws_apigatewayv2_api.razorpay.api_endpoint}/api/payment/status/{transactionId}"
    health   = "${aws_apigatewayv2_api.razorpay.api_endpoint}/api/health"
  }
}

output "lambda_function_name" {
  description = "Razorpay Lambda function name"
  value       = aws_lambda_function.razorpay.function_name
}

output "lambda_arn" {
  description = "Razorpay Lambda ARN"
  value       = aws_lambda_function.razorpay.arn
}
