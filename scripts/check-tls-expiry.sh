#!/usr/bin/env bash
set -euo pipefail
cert="${1:?certificate path required}"
days="${2:-30}"
[[ "$days" =~ ^[0-9]+$ ]] || exit 1
openssl x509 -in "$cert" -noout -enddate
openssl x509 -in "$cert" -noout -checkend "$((days * 86400))"
