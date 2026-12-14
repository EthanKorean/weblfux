#!/bin/bash
# 서버를 켜고, 준비되면 브라우저를 연다. 종료는 Ctrl+C (macOS, Linux 공용)
cd "$(dirname "$0")" || exit 1

# Gradle 8.14는 JDK 25를 지원하지 않으므로 JDK 17로 고정
java_major() { "$1" -version 2>&1 | sed -n 's/.*version "\([0-9]*\).*/\1/p' | head -1; }

find_jdk17() {
  # 1) macOS
  if [ -x /usr/libexec/java_home ]; then
    /usr/libexec/java_home -v 17 2>/dev/null && return 0
  fi
  # 2) 이미 JAVA_HOME이 17이면 그대로 사용
  if [ -n "$JAVA_HOME" ] && [ -x "$JAVA_HOME/bin/java" ] && [ "$(java_major "$JAVA_HOME/bin/java")" = "17" ]; then
    echo "$JAVA_HOME"; return 0
  fi
  # 3) Linux 기본 설치 위치 (Ubuntu: openjdk-17-jdk → /usr/lib/jvm/java-17-openjdk-*)
  for d in /usr/lib/jvm/java-17-* /usr/lib/jvm/jdk-17* /usr/lib/jvm/temurin-17*; do
    [ -x "$d/bin/java" ] && { echo "$d"; return 0; }
  done
  # 4) PATH의 java가 17이면 그대로 사용
  if command -v java >/dev/null 2>&1 && [ "$(java_major "$(command -v java)")" = "17" ]; then
    dirname "$(dirname "$(readlink -f "$(command -v java)")")"; return 0
  fi
  return 1
}

if ! JAVA_HOME="$(find_jdk17)"; then
  echo "JDK 17이 필요합니다. 설치 후 다시 실행하세요."
  echo "  Ubuntu: sudo apt install openjdk-17-jdk"
  echo "  macOS : brew install openjdk@17"
  exit 1
fi
export JAVA_HOME

# 포트는 application.properties에서 읽음 (없으면 8085)
PORT="$(grep -E '^server.port=' src/main/resources/application.properties | cut -d= -f2 | tr -d '[:space:]')"
PORT="${PORT:-8085}"

# 이미 PORT를 쓰는 프로그램이 있으면 엉뚱한 곳이 열리므로 중단
port_in_use() {
  if command -v lsof >/dev/null 2>&1; then
    lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1
  elif command -v ss >/dev/null 2>&1; then
    ss -ltn "sport = :$PORT" 2>/dev/null | grep -q LISTEN
  else
    (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null
  fi
}
if port_in_use; then
  echo "포트 ${PORT}를 이미 사용 중입니다. 이전 서버를 종료한 뒤 다시 실행하세요."
  exit 1
fi

# 브라우저 열기: macOS는 open, Linux는 xdg-open, 둘 다 없으면 주소만 안내
open_browser() {
  if command -v open >/dev/null 2>&1; then open "$1"
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$1" >/dev/null 2>&1
  else echo "브라우저에서 $1 을 열어 주세요."
  fi
}

# 서버가 뜰 때까지 최대 120초 기다렸다가 브라우저를 연다
PARENT=$$
(
  for _ in $(seq 1 60); do
    kill -0 "$PARENT" 2>/dev/null || exit 0   # 스크립트가 끝났으면 중단
    curl -sf -o /dev/null "http://localhost:$PORT/" && { open_browser "http://localhost:$PORT"; exit 0; }
    sleep 2
  done
  echo "120초 안에 서버가 응답하지 않았습니다. 위 로그를 확인하세요."
) &
WAITER=$!
trap 'pkill -P $WAITER 2>/dev/null; kill $WAITER 2>/dev/null' EXIT
./gradlew bootRun
