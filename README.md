# WebFlux 스터디

Spring WebFlux를 직접 돌려 보며 익히는 **스터디용** 프로젝트. HTTP/2·HTTP/3까지 이어서 봅니다.

## 시작
1. `./run.command` → 실험 화면 (http://localhost:8085, 원격이면 `http://<서버 IP>:8085`)
   - 포트를 바꾸려면: `./gradlew bootRun --args='--server.port=8000'`
2. 상단 메뉴 **① WebFlux 기초 → ② HTTP/2 → ③ HTTP/3** 순서로, [학습 가이드](docs/학습가이드.md)와 함께 진행

코딩 없이 화면에서 **예상 → 클릭 → 공장 현황판 관찰 → 해석** 방식. 시간이 없으면 **실험 4 → 5 → HTTP/2 실험 3**부터.

## 공장 현황판
실험 버튼을 누르면 제조공장 모니터링 화면처럼 요청(#1, #2…)이 흐름도를 따라 움직입니다.

```
① 보내는 쪽 ▶ ② 연결(통로) ▶ ③ 웨이터(이벤트 루프 스레드) ▶ ④ 작업장 ▶ ⑤ 완료
```
웨이터가 일하면 🟢, 블로킹으로 멈추면 🔴. 아래 로그가 "지금 무슨 일이 일어났는지"를 문장으로 알려 줍니다.
현황판 방송은 실험용 스레드와 분리된 전용 스레드가 보내서, 실험이 스레드를 멈춰도 현황판은 계속 움직입니다.

## 실험
| 화면 | # | 주제 | 볼 것 |
|---|---|---|---|
| ① WebFlux 기초 | 1 | Mono | 가벼운 작업은 요청을 받은 스레드가 그대로 끝냄 |
| | 2 | Flux | 0.5초마다 하나씩 도착(SSE) |
| | 3 | 구독 | 구독해야 실행됨 |
| | 4 | 블로킹 vs 논블로킹 | 요청 6개 동시 전송, 웨이터 빨간불 vs 초록불 |
| | 5 | boundedElastic | 블로킹 코드를 전담 직원(별도 풀)에게 |
| | 6 | 연산자 | map, filter, flatMap, zip, onErrorResume |
| ② HTTP/2 | 1 | 어떤 프로토콜로 왔나 | 같은 컨트롤러, 입구(포트)가 버전을 정함 |
| | 2 | 연결 개수 | 12개: HTTP/1.1 연결 6개·2초 vs HTTP/2 연결 1개·1초 |
| | 3 | HTTP/2 + 블로킹 | 연결 1개 = 웨이터 1명 → 6초 (HTTP/1.1은 3~4초) |
| | 4 | 해결책 | 논블로킹·boundedElastic은 HTTP/2에서도 1초 |
| ③ HTTP/3 | 1 | 패킷 분실 (시뮬레이션) | TCP는 모든 스트림이 멈춤, QUIC는 그 스트림만 |
| | 2 | Alt-Svc | "HTTP/3도 됩니다" 안내 헤더 |
| | 3 | 진짜 HTTP/3 요청 | UDP 소켓 하나 → 웨이터 1명에게 몰림 |
| | 4 | 내 브라우저는? | 자체 서명 인증서라 보통 HTTP/2로 조용히 돌아감 |

이벤트 루프 스레드를 2개로 제한해서(`StudyApplication`) 블로킹의 영향이 잘 보이게 했습니다.

## 포트
| 포트 | 용도 |
|---|---|
| `server.port` (기본 8085) | ① WebFlux 기초 화면, HTTP/1.1 |
| 8443 TCP | HTTPS + HTTP/2 (② ③ 화면) |
| 8443 UDP | HTTP/3 (QUIC) |
| 8444 TCP | HTTPS + HTTP/1.1 전용 (HTTP/2와 비교용) |
| 8001 / 8445 | 공장 현황판 방송 (HTTP 화면용 / HTTPS 화면용) |

원격 PC에서 접속하면 방화벽에서 위 포트를 열어야 할 수 있습니다 (Ubuntu: `sudo ufw allow 8443` 등, 8443은 UDP도).
포트는 `application.properties`의 `study.*`에서 바꿉니다.

## 인증서 (HTTP/2·3용)
- 브라우저는 HTTPS에서만 HTTP/2·3를 쓰므로 **자체 서명 인증서**가 필요합니다.
- **서버가 시작할 때 `certs/`에 인증서가 없으면 `scripts/make-cert.sh`(openssl)로 자동으로 만듭니다.** 다른 PC에서 pull 받아도 처음 실행 때 그 PC용으로 만들어집니다.
- `certs/`는 git에 올리지 않습니다. 이 PC의 IP가 인증서에 들어가기 때문입니다.
- 시작 로그에 **"인증서에 이 PC의 IP가 없습니다"** 또는 **"만료됐습니다"** 경고가 나오면 `certs/` 폴더를 지우고 다시 켜세요.
- 처음 HTTPS 화면을 열면 브라우저 경고가 뜹니다 → **고급 → 계속**. ② ③ 화면의 "준비 점검"이 수락이 필요한 포트를 알려 줍니다.

## 구성
- `LabController.java`: ① 실험 API (`/api/*`)
- `ProtocolController.java`: ② ③ 실험 API (`/api/proto/*`), HTTP/3 자기 호출 클라이언트
- `ProtocolServers.java`: HTTP/2·HTTP/1.1+TLS·HTTP/3 서버와 현황판 방송 서버를 추가로 띄움, 인증서 자동 생성·점검
- `MonitorHub.java`, `MonitorFilter.java`: 요청 단계를 현황판으로 방송
- `static/index.html`, `http2.html`, `http3.html`: 실험 화면 / `factory.js`: 공장 현황판 / `nav.js`: 메뉴 / `common.css`: 다크 테마
- `docs/학습가이드.md`: 개념 설명
- 테스트 (`./gradlew test`)
  - `ExerciseTest`: StepVerifier 예제 (빠름, 서버 없음)
  - `ThreadIntegrationTest`: 실제 서버로 스레드 확인
  - `ProtocolIntegrationTest`: 인증서 자동 생성, HTTP/2 연결 1개·블로킹 몰림, HTTP/3 응답, 현황판 방송 순서 (openssl 없으면 건너뜀)

## 필요
- **JDK 25** (`run.command`가 25로 고정. Gradle 9.2.1 wrapper 사용)
- 테스트를 직접 돌릴 때도 25로: `JAVA_HOME=<JDK25 경로> ./gradlew test` (맥: `$(/usr/libexec/java_home -v 25)`, Ubuntu: `/usr/lib/jvm/java-25-openjdk-amd64`)
- macOS 또는 Linux(Ubuntu). JDK 25 설치: `sudo apt install openjdk-25-jdk`
- **openssl** (HTTP/2·3 인증서용. 없으면 ① 화면만 동작)
- 브라우저가 자동으로 안 열리면(서버 환경 등) 터미널에 나온 주소를 직접 여세요
- 첫 실행은 인터넷 연결
