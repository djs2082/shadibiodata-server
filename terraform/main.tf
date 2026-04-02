terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }

  # Uncomment to store state in S3 (create the bucket manually first)
  # backend "s3" {
  #   bucket = "shadi-biodata-tf-state"
  #   key    = "payment/terraform.tfstate"
  #   region = "ap-south-1"
  # }
}

provider "aws" {
  region = var.aws_region
}

locals {
  prefix = "shadi-biodata"
  tags   = merge(var.tags, { Project = "shadi-biodata", ManagedBy = "terraform" })
}
