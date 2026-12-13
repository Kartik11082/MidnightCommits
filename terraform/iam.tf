# What the instance itself may do: be managed through SSM Session Manager,
# and read its two secrets. Nothing else.

data "aws_caller_identity" "current" {}

data "aws_iam_policy_document" "ec2_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "server" {
  name               = "midnight-commits-server"
  assume_role_policy = data.aws_iam_policy_document.ec2_assume.json
}

# Session Manager: shell access without SSH keys or an open port 22.
resource "aws_iam_role_policy_attachment" "ssm_core" {
  role       = aws_iam_role.server.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

# The secrets are SecureString parameters under /midnight-commits/, created
# with the AWS CLI, not by Terraform (see README.md): a parameter managed by
# Terraform is read back into the state file, secret value included. They
# use the AWS-managed aws/ssm key, so no KMS permission is needed here.
data "aws_iam_policy_document" "read_secrets" {
  statement {
    actions   = ["ssm:GetParameter", "ssm:GetParameters"]
    resources = ["arn:aws:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter/midnight-commits/*"]
  }
}

resource "aws_iam_role_policy" "read_secrets" {
  name   = "read-midnight-commits-secrets"
  role   = aws_iam_role.server.id
  policy = data.aws_iam_policy_document.read_secrets.json
}

resource "aws_iam_instance_profile" "server" {
  name = "midnight-commits-server"
  role = aws_iam_role.server.name
}
