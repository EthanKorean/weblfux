#!/bin/bash
# HTTP/2·HTTP/3 실험용 자체 서명 인증서를 만든다 (openssl 필요).
#   사용법: scripts/make-cert.sh [출력 폴더]   (기본: 프로젝트의 certs/)
#   결과  : server.crt (인증서), server.key (PKCS#8 개인키)
# 서버가 시작할 때 인증서가 없으면 이 스크립트를 자동으로 실행한다(ProtocolServers).
# PC가 바뀌어 IP가 달라졌으면 certs/를 지우고 서버를 다시 켜면 새로 만들어진다.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/certs}"
mkdir -p "$OUT"

if ! command -v openssl >/dev/null 2>&1; then
  echo "openssl이 없습니다. 설치 후 다시 실행하세요 (Ubuntu: sudo apt install openssl)" >&2
  exit 1
fi

# 이 PC의 IP 목록: 원격에서 IP로 접속할 때 주소가 인증서와 맞도록 SAN에 넣는다
local_ips() {
  if hostname -I >/dev/null 2>&1; then
    hostname -I | tr ' ' '\n'
  elif command -v ifconfig >/dev/null 2>&1; then     # macOS
    ifconfig | awk '/inet6? /{print $2}' | sed 's/%.*//'
  fi
}

SAN="DNS:localhost,IP:127.0.0.1,IP:::1"
HOST="$(hostname 2>/dev/null || true)"
[ -n "$HOST" ] && [ "$HOST" != "localhost" ] && SAN="$SAN,DNS:$HOST"
for ip in $(local_ips); do
  case "$ip" in ""|127.0.0.1|::1|fe80:*) continue ;; esac
  SAN="$SAN,IP:$ip"
done

CONF="$(mktemp)"
trap 'rm -f "$CONF"' EXIT
cat > "$CONF" <<EOF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = webflux-study
[ext]
subjectAltName = $SAN
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = serverAuth
EOF

# EC P-256 키: TLS 1.3(HTTP/3 QUIC 필수)에서 잘 쓰이는 형식. genpkey는 PKCS#8로 저장함
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$OUT/server.key" 2>/dev/null
openssl req -x509 -new -key "$OUT/server.key" -out "$OUT/server.crt" -days 365 -config "$CONF"
chmod 600 "$OUT/server.key"

echo "인증서를 만들었습니다: $OUT/server.crt (1년 유효)"
echo "  들어간 주소: $SAN"
