# The one machine: Docker Compose runs Kafka, TimescaleDB, the pipeline and
# the API on it. Only CloudFront can reach it, on port 8000.

# Latest Amazon Linux 2023 image for ARM (Graviton), looked up when the
# instance is first created. ignore_changes below keeps a newer image from
# replacing the instance later.
data "aws_ssm_parameter" "al2023_arm64" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

data "aws_vpc" "default" {
  default = true
}

# The addresses CloudFront uses to reach origins, kept up to date by AWS.
data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

resource "aws_security_group" "server" {
  name        = "midnight-commits-server"
  description = "api.py on port 8000, from CloudFront only. No SSH: shell access is SSM Session Manager."
  vpc_id      = data.aws_vpc.default.id
}

# The prefix list counts as about 55 of a security group's 60 rules, so this
# group should hold no other inbound rules.
resource "aws_vpc_security_group_ingress_rule" "api_from_cloudfront" {
  security_group_id = aws_security_group.server.id
  description       = "CloudFront to api.py"
  ip_protocol       = "tcp"
  from_port         = 8000
  to_port           = 8000
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront.id
}

resource "aws_vpc_security_group_egress_rule" "all_outbound" {
  security_group_id = aws_security_group.server.id
  description       = "GitHub API, package and image downloads, AWS APIs"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_instance" "server" {
  ami                    = nonsensitive(data.aws_ssm_parameter.al2023_arm64.value)
  instance_type          = var.instance_type
  vpc_security_group_ids = [aws_security_group.server.id]
  iam_instance_profile   = aws_iam_instance_profile.server.name

  user_data = templatefile("${path.module}/user_data.sh.tftpl", {
    region          = var.region
    repo_url        = var.repo_url
    repo_branch     = var.repo_branch
    compose_version = var.compose_version
    buildx_version  = var.buildx_version
  })

  # Instance metadata only with a session token (IMDSv2).
  metadata_options {
    http_tokens = "required"
  }

  root_block_device {
    volume_type = "gp3"
    volume_size = var.volume_size_gb
    encrypted   = true
  }

  tags = {
    Name = "midnight-commits"
  }

  # The Kafka log and the database live on this instance's disk. A new AMI
  # or an edited startup script must not replace the instance and wipe them.
  lifecycle {
    ignore_changes = [ami, user_data]
  }
}

# A fixed public address. CloudFront reaches the instance by the EIP's DNS
# name (ec2-....compute.amazonaws.com): an origin must be a name, not an IP.
resource "aws_eip" "server" {
  instance = aws_instance.server.id
  domain   = "vpc"
}
