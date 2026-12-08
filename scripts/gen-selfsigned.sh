#!/usr/bin/env bash
# Creates a self-signed TLS certificate (with a private CA) for Crish Crash.
#
# Usage: scripts/gen-selfsigned.sh [-d DIR] [-n NAME]... [-i IP]... [-D DAYS] [-k ec|rsa]
#   -d DIR   output directory            (default: ./tls)
#   -n NAME  DNS name, repeatable        (default: localhost and $(hostname -f))
#   -i IP    IP address, repeatable      (default: 127.0.0.1 and ::1)
#   -D DAYS  validity in days            (default: 825)
#   -k TYPE  key type: ec (P-256) or rsa (3072 bit)  (default: ec)
#
# Output: DIR/ca.pem (import this into your browser/OS trust store to get rid
# of the warning), DIR/fullchain.pem, DIR/privkey.pem.
set -euo pipefail

dir=./tls days=825 keytype=ec
names=() ips=()
while getopts "d:n:i:D:k:h" o; do
  case "$o" in
    d) dir=$OPTARG ;;
    n) names+=("$OPTARG") ;;
    i) ips+=("$OPTARG") ;;
    D) days=$OPTARG ;;
    k) keytype=$OPTARG ;;
    *) sed -n '2,15p' "$0"; exit 1 ;;
  esac
done
command -v openssl >/dev/null || { echo "openssl is required" >&2; exit 1; }
[ ${#names[@]} -eq 0 ] && names=(localhost "$(hostname -f 2>/dev/null || hostname)")
[ ${#ips[@]} -eq 0 ] && ips=(127.0.0.1 ::1)

umask 077
mkdir -p "$dir"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

genkey() {
  if [ "$keytype" = rsa ]; then openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$1" 2>/dev/null
  else openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$1"; fi
}

# 1. local CA
genkey "$tmp/ca.key"
openssl req -x509 -new -key "$tmp/ca.key" -sha256 -days "$days" -subj "/CN=Crish Crash local CA" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" \
  -out "$dir/ca.pem"

# 2. server certificate
san=""
for n in "${names[@]}"; do san+="DNS:$n,"; done
for i in "${ips[@]}"; do san+="IP:$i,"; done
san=${san%,}
genkey "$dir/privkey.pem"
openssl req -new -key "$dir/privkey.pem" -subj "/CN=${names[0]}" -out "$tmp/server.csr"
cat > "$tmp/ext.cnf" <<EXT
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=$san
EXT
openssl x509 -req -in "$tmp/server.csr" -CA "$dir/ca.pem" -CAkey "$tmp/ca.key" -CAcreateserial \
  -days "$days" -sha256 -extfile "$tmp/ext.cnf" -out "$tmp/cert.pem" 2>/dev/null
cat "$tmp/cert.pem" "$dir/ca.pem" > "$dir/fullchain.pem"
chmod 600 "$dir/privkey.pem"
chmod 644 "$dir/fullchain.pem" "$dir/ca.pem"

echo "Created:"
echo "  $dir/fullchain.pem  (certificate chain)"
echo "  $dir/privkey.pem    (private key)"
echo "  $dir/ca.pem         (trust this CA in your browser to avoid warnings)"
echo "SANs: $san"
echo
echo "Run:  crishcrash -tls -tls-cert $dir/fullchain.pem -tls-key $dir/privkey.pem -port 8443"
