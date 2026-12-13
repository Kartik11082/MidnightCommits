terraform {
  # 1.10 or later: the S3 backend can lock state itself (use_lockfile),
  # so no DynamoDB table is needed.
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # State lives in an S3 bucket created once by hand. A backend block can't
  # read variables, so the bucket name and region come from backend.hcl:
  #   terraform init -backend-config=backend.hcl
  # (copy backend.hcl.example to backend.hcl and fill it in).
  backend "s3" {}
}

provider "aws" {
  region = var.region

  # Every resource gets this tag, so the project's resources are easy to
  # find in the console and in the bill.
  default_tags {
    tags = {
      Project = "midnight-commits"
    }
  }
}
