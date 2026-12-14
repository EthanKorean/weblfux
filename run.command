#!/bin/bash
# 서버를 켜고, 준비되면 브라우저를 연다. 종료는 Ctrl+C
cd "$(dirname "$0")" || exit 1

# Gradle 8.14는 JDK 25를 지원하지 않으므로 17로 고정
if ! JAVA_HOME="$(/usr/libexec/java_home -v 17 2>/dev/null)"; then
  echo "JDK 17이 필요합니다. 설치 후 다시 실행하세요."
  exit 1
fi
export JAVA_HOME

# 포트는 application.properties에서 읽음 (없으면 8085)
PORT="$(grep -E '^server.port=' src/main/resources/application.properties | cut -d= -f2 | tr -d '[:space:]')"
PORT="${PORT:-8085}"

# 이미 PORT를 쓰는 프로그램이 있으면 엉뚱한 곳이 열리므로 중단
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "포트 $PORT를 이미 사용 중입니다. 이전 서버를 종료한 뒤 다시 실행하세요."
  exit 1
fi

# 서버가 뜰 때까지 최대 120초 기다렸다가 브라우저를 연다
PARENT=$$
(
  for _ in $(seq 1 60); do
    kill -0 "$PARENT" 2>/dev/null || exit 0   # 스크립트가 끝났으면 중단
    curl -sf -o /dev/null "http://localhost:$PORT/" && { open "http://localhost:$PORT"; exit 0; }
    sleep 2
  done
  echo "120초 안에 서버가 응답하지 않았습니다. 위 로그를 확인하세요."
) &
WAITER=$!
trap 'pkill -P $WAITER 2>/dev/null; kill $WAITER 2>/dev/null' EXIT
./gradlew bootRun
