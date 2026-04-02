variable "region" {}
variable "lambda_name" {}
variable "runtime" {}
variable "handler" {}
variable "timeout" {}
variable "memory_size" {}

variable "cors_allowed_origins" {
  type = list(string)
}

variable "cors_allowed_methods" {
  type = list(string)
}

variable "cors_allowed_headers" {
  type = list(string)
}

variable "environment_variables" {
  type = map(string)
}