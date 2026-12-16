#!/usr/bin/env bash
set -euo pipefail
umask 077
host="${1:?Usage: generate-tls-certificate.sh hostname output-directory}"
out="${2:?Specify a secure output directory outside the repository}"
[[ "$host" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || exit 1
mkdir -m 700 "$out"
openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days 90 -keyout "$out/server.key" -out "$out/server.crt" -subj "/CN=$host" -addext "subjectAltName=DNS:$host" -addext "basicConstraints=critical,CA:FALSE" -addext "extendedKeyUsage=serverAuth"
printf 'sha256/' > "$out/server.pin"
openssl x509 -in "$out/server.crt" -pubkey -noout | openssl pkey -pubin -outform DER | openssl dgst -sha256 -binary | openssl base64 -A >> "$out/server.pin"
printf '\n' >> "$out/server.pin"
