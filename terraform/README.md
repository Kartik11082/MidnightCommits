# Midnight Commits on AWS

Terraform for the setup described in `ARCHITECTURE_PLAN.md` (AWS deployment).
This folder so far creates the server half: one EC2 instance running the
Docker Compose stack, its Elastic IP, a security group that only lets
CloudFront in, and an IAM role for Session Manager and the secrets.

## Once, before the first apply

1. **State bucket.** Terraform keeps its record of what it created in S3.
   Create a bucket with versioning, then copy `backend.hcl.example` to
   `backend.hcl` (not committed) and put the bucket name in it:

   ```bash
   aws s3api create-bucket --bucket midnight-commits-tfstate-<account-id> --region us-east-1
   aws s3api put-bucket-versioning --bucket midnight-commits-tfstate-<account-id> \
     --versioning-configuration Status=Enabled
   ```

2. **Secrets.** The instance reads two SecureString parameters on first
   start. They are created here, not by Terraform, so their values never
   enter the Terraform state file:

   ```bash
   aws ssm put-parameter --region us-east-1 --type SecureString \
     --name /midnight-commits/github_token --value <github-token>
   aws ssm put-parameter --region us-east-1 --type SecureString \
     --name /midnight-commits/db_password --value <a-new-random-password>
   ```

3. **Branch.** The instance clones `main` by default. Merge the work first,
   or pass `-var repo_branch=<branch>`.

## Create, check, destroy

```bash
cd terraform
terraform init -backend-config=backend.hcl
terraform plan
terraform apply
```

- First start takes a few minutes (packages, image build). Follow it from a
  shell on the instance: `aws ssm start-session --target <instance_id>`, then
  `sudo tail -f /var/log/cloud-init-output.log`.
- `terraform destroy` removes everything except the state bucket and the two
  parameters. The database is on the instance's disk and is deleted with it.
