#!/usr/bin/env bash
set -euo pipefail
umask 077
host="${1:?hostname required}"
old="${2:?existing certificate directory required}"
out="${3:?new output directory required}"
[[ "$host" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || exit 1
mkdir -m 700 "$out"
install -m 600 "$old/server.key" "$out/server.key"
openssl req -x509 -new -key "$out/server.key" -sha256 -days 90 -out "$out/server.crt" -subj "/CN=$host" -addext "subjectAltName=DNS:$host" -addext "basicConstraints=critical,CA:FALSE" -addext "extendedKeyUsage=serverAuth"
printf 'sha256/' > "$out/server.pin"
openssl x509 -in "$out/server.crt" -pubkey -noout | openssl pkey -pubin -outform DER | openssl dgst -sha256 -binary | openssl base64 -A >> "$out/server.pin"
printf '\n' >> "$out/server.pin"
cmp "$old/server.pin" "$out/server.pin"
