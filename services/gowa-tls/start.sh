#!/bin/sh
set -eu
umask 077
: "${TLS_CERT_PEM:?missing TLS certificate}"
: "${TLS_KEY_PEM:?missing TLS private key}"
: "${GOWA_UPSTREAM:?missing upstream}"
case "$GOWA_UPSTREAM" in *[!a-zA-Z0-9.:-]*) exit 1;; esac
mkdir -p /run/relaywa-tls
printf '%s\n' "$TLS_CERT_PEM" > /run/relaywa-tls/cert.pem
printf '%s\n' "$TLS_KEY_PEM" > /run/relaywa-tls/key.pem
unset TLS_CERT_PEM TLS_KEY_PEM
cat > /etc/nginx/conf.d/default.conf <<EOF
server {
  listen 3443 ssl;
  ssl_certificate /run/relaywa-tls/cert.pem;
  ssl_certificate_key /run/relaywa-tls/key.pem;
  ssl_protocols TLSv1.2 TLSv1.3;
  client_max_body_size 8m;
  location / {
    proxy_pass http://$GOWA_UPSTREAM;
    proxy_connect_timeout 5s;
    proxy_read_timeout 30s;
  }
}
EOF
nginx -t
exec nginx -g 'daemon off;'
