# Midnight Commits on AWS

Terraform for the setup described in `ARCHITECTURE_PLAN.md` (AWS deployment).
Everything regional is in us-east-2 (Ohio), set by `region` in
`variables.tf`; CloudFront is global. The secrets and the state bucket must
be in the same region as `region`.
- `server.tf`, `iam.tf`, `user_data.sh.tftpl`: one EC2 instance running the
  Docker Compose stack, its Elastic IP, a security group that only lets
  CloudFront in, and an IAM role for Session Manager and the secrets.
- `edge.tf`: a private S3 bucket for the dashboard and one CloudFront
  distribution (`https://dxxxx.cloudfront.net`) that serves it and forwards
  `/stats/*` (cached 60 s) and `/ws` to the instance.

## Once, before the first apply

1. **State bucket.** Terraform keeps its record of what it created in S3.
   Create a bucket with versioning, then copy `backend.hcl.example` to
   `backend.hcl` (not committed) and put the bucket name in it:

   ```bash
   aws s3api create-bucket --bucket midnight-commits-tfstate-<account-id> --region us-east-2 \
     --create-bucket-configuration LocationConstraint=us-east-2
   aws s3api put-bucket-versioning --bucket midnight-commits-tfstate-<account-id> \
     --versioning-configuration Status=Enabled
   ```

2. **Secrets.** The instance reads two SecureString parameters on first
   start. They are created here, not by Terraform, so their values never
   enter the Terraform state file:

   ```bash
   aws ssm put-parameter --region us-east-2 --type SecureString \
     --name /midnight-commits/github_token --value <github-token>
   aws ssm put-parameter --region us-east-2 --type SecureString \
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

- The first apply takes 10-15 minutes, mostly CloudFront. It prints
  `dashboard_url`, `dashboard_bucket`, `distribution_id`, `instance_id` and
  `origin_dns_name`.
- The instance's first start takes a few more minutes (packages, image build). Follow it from a
  shell on the instance (needs the AWS CLI's Session Manager plugin):
  `aws ssm start-session --region us-east-2 --target <instance_id>`, then
  `sudo tail -f /var/log/cloud-init-output.log`.
- `terraform destroy` removes everything except the state bucket and the two
  parameters. The database is on the instance's disk and is deleted with it.

## Update the server

The instance does not update itself. After merging a change to the pipeline,
the API or the Compose files into the branch it cloned, open a shell on it:

```bash
aws ssm start-session --region us-east-2 --target <instance_id>
```

Then, on the instance:

```bash
sudo -i
cd /opt/midnight-commits
git pull
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
docker compose ps
```

`schema.sql` only runs when the database volume is new, so apply a schema
change by hand. `terraform apply` doesn't deploy code, and an edited startup
script doesn't replace the instance.

## Upload the dashboard

The bucket starts empty, so the URL shows an error until the first upload.
Run this after the first apply and after every dashboard change:

```bash
cd dashboard
npm run build
aws s3 sync dist/ s3://$(terraform -chdir=../terraform output -raw dashboard_bucket) --delete
aws cloudfront create-invalidation --paths /index.html \
  --distribution-id $(terraform -chdir=../terraform output -raw distribution_id)
```

Only `index.html` needs invalidating: every other file has a content hash in
its name, so a new build uploads new names.
