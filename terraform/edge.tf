# The public side: one CloudFront distribution at https://dxxxx.cloudfront.net
# serves the dashboard from a private S3 bucket and forwards /stats/* and
# /ws to api.py on the instance. CloudFront's own certificate provides
# HTTPS, so no domain is needed.

# --- Dashboard files ---

# Bucket names are global across all AWS accounts; the account id makes
# this one unique.
resource "aws_s3_bucket" "dashboard" {
  bucket = "midnight-commits-dashboard-${data.aws_caller_identity.current.account_id}"

  # Only build output lives here and `npm run build` recreates it, so
  # `terraform destroy` may delete the bucket with its files.
  force_destroy = true
}

# No public access at all: visitors get the files through CloudFront only.
resource "aws_s3_bucket_public_access_block" "dashboard" {
  bucket                  = aws_s3_bucket.dashboard.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Origin Access Control: CloudFront signs its requests to the bucket.
resource "aws_cloudfront_origin_access_control" "dashboard" {
  name                              = "midnight-commits-dashboard"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# The bucket answers signed requests from this distribution and nobody else.
data "aws_iam_policy_document" "dashboard_from_cloudfront" {
  statement {
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.dashboard.arn}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.site.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "dashboard" {
  bucket = aws_s3_bucket.dashboard.id
  policy = data.aws_iam_policy_document.dashboard_from_cloudfront.json
}

# --- Caching ---

# AWS's ready-made policies.
data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "caching_disabled" {
  name = "Managed-CachingDisabled"
}

# Forwards every viewer header except Host, which includes the WebSocket
# upgrade headers (Sec-WebSocket-Key and friends) that /ws needs.
data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

# /stats/* answers are kept for 60 seconds, the dashboard's own polling
# interval: however many people watch, the database answers each question
# about once a minute. The query string is part of the key, so ?hours=24
# and ?hours=168 are cached separately (country is for /stats/timeline).
resource "aws_cloudfront_cache_policy" "stats" {
  name        = "midnight-commits-stats-60s"
  comment     = "API stats: 60 s, keyed by hours and country"
  min_ttl     = 0
  default_ttl = 60
  max_ttl     = 60

  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_gzip   = true
    enable_accept_encoding_brotli = true

    cookies_config {
      cookie_behavior = "none"
    }
    headers_config {
      header_behavior = "none"
    }
    query_strings_config {
      query_string_behavior = "whitelist"
      query_strings {
        items = ["hours", "country"]
      }
    }
  }
}

# --- The distribution ---

resource "aws_cloudfront_distribution" "site" {
  enabled             = true
  comment             = "Midnight Commits dashboard and API"
  default_root_object = "index.html"
  is_ipv6_enabled     = true
  # Edge locations in North America and Europe only: the cheapest class.
  price_class = "PriceClass_100"

  origin {
    origin_id                = "dashboard"
    domain_name              = aws_s3_bucket.dashboard.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.dashboard.id
  }

  # The instance, by the Elastic IP's DNS name. Plain HTTP on port 8000:
  # HTTPS ends at CloudFront, and the security group admits only CloudFront.
  origin {
    origin_id   = "api"
    domain_name = aws_eip.server.public_dns

    custom_origin_config {
      http_port              = 8000
      https_port             = 443
      origin_protocol_policy = "http-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  # Everything else: the dashboard files.
  default_cache_behavior {
    target_origin_id       = "dashboard"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.caching_optimized.id
    compress               = true
  }

  ordered_cache_behavior {
    path_pattern           = "/stats/*"
    target_origin_id       = "api"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = aws_cloudfront_cache_policy.stats.id
    compress               = true
  }

  # The live stream: never cached, upgrade headers passed through.
  ordered_cache_behavior {
    path_pattern             = "/ws"
    target_origin_id         = "api"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.caching_disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # CloudFront's own certificate for *.cloudfront.net.
  viewer_certificate {
    cloudfront_default_certificate = true
  }
}
