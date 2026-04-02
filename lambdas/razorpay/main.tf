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

# ─── Razorpay Lambda + API Gateway ────────────────────────────────────────────

resource "aws_cloudwatch_log_group" "razorpay" {
  name              = "/aws/lambda/${local.prefix}-razorpay"
  retention_in_days = 30
  tags              = local.tags
}

resource "aws_lambda_function" "razorpay" {
  function_name    = "${local.prefix}-razorpay"
  description      = "Razorpay payment handler — ShadiBiodata.com"
  filename         = var.lambda_zip
  source_code_hash = filebase64sha256(var.lambda_zip)
  runtime          = "nodejs20.x"
  handler          = "lambda.handler"
  role             = var.lambda_role_arn
  timeout          = 30
  memory_size      = 256

  environment {
    variables = {
      NODE_ENV                = var.node_env
      RAZORPAY_KEY_ID         = var.razorpay_key_id
      RAZORPAY_KEY_SECRET     = var.razorpay_key_secret
      RAZORPAY_WEBHOOK_SECRET = var.razorpay_webhook_secret
      REDIRECT_URL            = var.redirect_url
      FRONTEND_URL            = var.frontend_url
      PAYMENTS_TABLE          = var.dynamo_table_name
    }
  }

  depends_on = [aws_cloudwatch_log_group.razorpay]
  tags       = merge(local.tags, { Gateway = "razorpay" })
}

resource "aws_apigatewayv2_api" "razorpay" {
  name          = "${local.prefix}-razorpay-api"
  protocol_type = "HTTP"
  description   = "Razorpay payment API — ShadiBiodata.com"

  cors_configuration {
    allow_credentials = false
    allow_headers     = ["*"]
    allow_methods     = ["GET", "POST", "OPTIONS"]
    allow_origins     = [var.frontend_url]
    max_age           = 0
  }

  tags = merge(local.tags, { Gateway = "razorpay" })
}

resource "aws_apigatewayv2_integration" "razorpay" {
  api_id                 = aws_apigatewayv2_api.razorpay.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.razorpay.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "razorpay_initiate" {
  api_id    = aws_apigatewayv2_api.razorpay.id
  route_key = "POST /api/payment/initiate"
  target    = "integrations/${aws_apigatewayv2_integration.razorpay.id}"
}

resource "aws_apigatewayv2_route" "razorpay_verify" {
  api_id    = aws_apigatewayv2_api.razorpay.id
  route_key = "POST /api/payment/verify"
  target    = "integrations/${aws_apigatewayv2_integration.razorpay.id}"
}

resource "aws_apigatewayv2_route" "razorpay_webhook" {
  api_id    = aws_apigatewayv2_api.razorpay.id
  route_key = "POST /api/payment/webhook"
  target    = "integrations/${aws_apigatewayv2_integration.razorpay.id}"
}

resource "aws_apigatewayv2_route" "razorpay_status" {
  api_id    = aws_apigatewayv2_api.razorpay.id
  route_key = "GET /api/payment/status/{transactionId}"
  target    = "integrations/${aws_apigatewayv2_integration.razorpay.id}"
}

resource "aws_apigatewayv2_route" "razorpay_health" {
  api_id    = aws_apigatewayv2_api.razorpay.id
  route_key = "GET /api/health"
  target    = "integrations/${aws_apigatewayv2_integration.razorpay.id}"
}

resource "aws_apigatewayv2_stage" "razorpay" {
  api_id      = aws_apigatewayv2_api.razorpay.id
  name        = "$default"
  auto_deploy = true
  tags        = local.tags
}

resource "aws_lambda_permission" "razorpay_apigw" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.razorpay.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.razorpay.execution_arn}/*/*"
}
