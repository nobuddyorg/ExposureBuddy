terraform {
  required_version = "~> 1.13"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.30"
    }
  }
}

locals {
  zone_id = "98dc5ccbc5aa608fc477020345e68e84" # nobuddy.org
  name    = "exposure.nobuddy.org"
}

# No state is stored: every run looks the record up and imports it, so removing it is done by hand in Cloudflare.
data "cloudflare_dns_records" "existing" {
  zone_id = local.zone_id
  type    = "CNAME"
  name    = { exact = local.name }
}

import {
  for_each = toset(data.cloudflare_dns_records.existing.result[*].id)
  to       = cloudflare_dns_record.site
  id       = "${local.zone_id}/${each.key}"
}

resource "cloudflare_dns_record" "site" {
  zone_id = local.zone_id
  type    = "CNAME"
  name    = local.name
  content = "nobuddyorg.github.io"
  comment = "GitHub Pages: nobuddyorg/ExposureBuddy"
  ttl     = 1 # automatic
  proxied = false
}
