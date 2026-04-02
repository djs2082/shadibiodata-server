terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
}

provider "aws" {
  region = var.aws_region
}

locals {
  prefix = "shadi-biodata"
  tags   = merge(var.tags, { Project = "shadi-biodata", ManagedBy = "terraform" })
}

# ─── PhonePe Lambda + API Gateway ─────────────────────────────────────────────

resource "aws_cloudwatch_log_group" "phonepe" {
  name              = "/aws/lambda/${local.prefix}-phonepe"
  retention_in_days = 30
  tags              = local.tags
}

resource "aws_lambda_function" "phonepe" {
  function_name    = "${local.prefix}-phonepe"
  description      = "PhonePe payment handler — ShadiBiodata.com"
  filename         = var.lambda_zip
  source_code_hash = filebase64sha256(var.lambda_zip)
  runtime          = "nodejs20.x"
  handler          = "lambda.handler"
  role             = var.lambda_role_arn
  timeout          = 30
  memory_size      = 256

  environment {
    variables = {
      NODE_ENV               = var.node_env
      PHONEPE_CLIENT_ID      = var.phonepe_client_id
      PHONEPE_CLIENT_SECRET  = var.phonepe_client_secret
      PHONEPE_CLIENT_VERSION = var.phonepe_client_version
      PHONEPE_API_BASE       = var.phonepe_api_base
      REDIRECT_URL           = var.redirect_url
      CALLBACK_URL           = "${aws_apigatewayv2_api.phonepe.api_endpoint}/api/payment/callback"
      FRONTEND_URL           = var.frontend_url
      PAYMENTS_TABLE         = var.dynamo_table_name
    }
  }

  depends_on = [aws_cloudwatch_log_group.phonepe]
  tags       = merge(local.tags, { Gateway = "phonepe" })
}

resource "aws_apigatewayv2_api" "phonepe" {
  name          = "${local.prefix}-phonepe-api"
  protocol_type = "HTTP"
  description   = "PhonePe payment API — ShadiBiodata.com"

  # CORS is handled by the Lambda function itself (shared/http.mjs)
  # Do NOT add cors_configuration here — it causes duplicate headers

  tags = merge(local.tags, { Gateway = "phonepe" })
}

resource "aws_apigatewayv2_integration" "phonepe" {
  api_id                 = aws_apigatewayv2_api.phonepe.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.phonepe.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "phonepe_initiate" {
  api_id    = aws_apigatewayv2_api.phonepe.id
  route_key = "POST /api/payment/initiate"
  target    = "integrations/${aws_apigatewayv2_integration.phonepe.id}"
}

resource "aws_apigatewayv2_route" "phonepe_callback" {
  api_id    = aws_apigatewayv2_api.phonepe.id
  route_key = "POST /api/payment/callback"
  target    = "integrations/${aws_apigatewayv2_integration.phonepe.id}"
}

resource "aws_apigatewayv2_route" "phonepe_status" {
  api_id    = aws_apigatewayv2_api.phonepe.id
  route_key = "GET /api/payment/status/{transactionId}"
  target    = "integrations/${aws_apigatewayv2_integration.phonepe.id}"
}

resource "aws_apigatewayv2_route" "phonepe_health" {
  api_id    = aws_apigatewayv2_api.phonepe.id
  route_key = "GET /api/health"
  target    = "integrations/${aws_apigatewayv2_integration.phonepe.id}"
}

resource "aws_apigatewayv2_stage" "phonepe" {
  api_id      = aws_apigatewayv2_api.phonepe.id
  name        = "$default"
  auto_deploy = true
  tags        = local.tags
}

resource "aws_lambda_permission" "phonepe_apigw" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.phonepe.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.phonepe.execution_arn}/*/*"
}
