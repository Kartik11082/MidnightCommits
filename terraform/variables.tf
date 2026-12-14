variable "region" {
  description = "AWS region for every resource."
  type        = string
  default     = "us-east-2" # Ohio
}

variable "instance_type" {
  description = "EC2 size. ARM (t4g) to match the arm64 AMI. The stack measured about 1 GB with Kafka's heap capped, so 2 GB is enough."
  type        = string
  default     = "t4g.small"
}

variable "volume_size_gb" {
  description = "Root disk. Postgres grows about 5 GB a month until a retention policy is added."
  type        = number
  default     = 30
}

variable "repo_url" {
  description = "Git repository the instance clones on first start (public, so no credentials)."
  type        = string
  default     = "https://github.com/Kartik11082/MidnightCommits.git"
}

variable "repo_branch" {
  description = "Branch the instance runs."
  type        = string
  default     = "main"
}

variable "buildx_version" {
  description = "Docker Buildx release installed on the instance. Compose builds images with it and needs 0.17 or later; Amazon Linux's own is older."
  type        = string
  default     = "v0.39.0"
}

variable "compose_version" {
  description = "Docker Compose release installed on the instance (Amazon Linux doesn't package it). Needs 2.24 or later for docker-compose.prod.yml."
  type        = string
  default     = "v5.8.1"
}
