output "instance_id" {
  description = "For Session Manager: aws ssm start-session --target <instance_id>"
  value       = aws_instance.server.id
}

output "origin_dns_name" {
  description = "The name CloudFront uses to reach the API on the instance."
  value       = aws_eip.server.public_dns
}
