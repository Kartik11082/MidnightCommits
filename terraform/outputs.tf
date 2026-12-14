output "instance_id" {
  description = "For Session Manager: aws ssm start-session --target <instance_id>"
  value       = aws_instance.server.id
}

output "origin_dns_name" {
  description = "The name CloudFront uses to reach the API on the instance."
  value       = aws_eip.server.public_dns
}

output "dashboard_url" {
  description = "The public address of the dashboard and its API."
  value       = "https://${aws_cloudfront_distribution.site.domain_name}"
}

output "dashboard_bucket" {
  description = "Where `aws s3 sync` uploads the dashboard build."
  value       = aws_s3_bucket.dashboard.bucket
}

output "distribution_id" {
  description = "For cache invalidations after a dashboard upload."
  value       = aws_cloudfront_distribution.site.id
}
