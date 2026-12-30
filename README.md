# WebFlux 스터디

Spring WebFlux를 직접 돌려 보며 익히는 **스터디용** 프로젝트. HTTP/2·HTTP/3까지 이어서 봅니다.

## 시작
1. `./run.command` → 실험 화면 (http://localhost:8085, 원격이면 `http://<서버 IP>:8085`)
   - 포트를 바꾸려면: `./gradlew bootRun --args='--server.port=8000'`
2. 상단 메뉴 **① WebFlux → ② HTTP/2 → ③ HTTP/3 → ④ 실전** 순서로, [학습 가이드](docs/학습가이드.md)와 함께 진행

각 화면은 **해결하려는 문제 → 해결 방법 → 핵심 개념 → 실험** 순서입니다. 왼쪽 목차로 원하는 곳으로 이동합니다.

## 요청 현황판
```
① 보내는 쪽 ▶ ② 연결 ▶ ③ 이벤트 루프 ▶ ④ 1초를 기다리는 곳 ▶ ⑤ 완료
```
- 흐름도: 요청이 단계별로 이동. 이벤트 루프는 실행 중이면 초록, 멈추면 빨강
- 타임라인(canvas): 요청마다 어디서 얼마나 기다렸는지, 이벤트 루프마다 언제 일하고 언제 멈췄는지
- 표: 요청별 연결, 이벤트 루프, 실행 스레드, 시간
- 방송은 전용 스레드가 담당하므로 실험이 이벤트 루프를 막아도 계속 갱신

## 네트워크 바
- 화면 아래에 고정된 바. 누르면 개발자도구의 네트워크 탭처럼 요청별 시간이 펼쳐집니다.
- 요청 현황판은 서버가 처리하는 모습을, 네트워크 바는 브라우저가 보내고 받는 모습을 보여 줍니다.
- 시간과 프로토콜은 브라우저가 잰 값, 연결 번호는 서버가 알려 준 클라이언트 포트입니다.
- 줄에 마우스를 올리면 요청·응답의 헤더와 바디가, 시간 막대에 올리면 구간별 시간이 나옵니다.
  - 요청 헤더는 서버가 받은 값입니다. `Cookie`와 `Authorization`은 값을 숨깁니다.

## 실험
| 화면 | 단계 | # | 주제 | 확인할 것 |
|---|---|---|---|---|
| ① WebFlux | 1 왜 필요할까 | 0 | Spring MVC와 WebFlux 비교 | 요청 12개: MVC 스레드 4개 3초, 12개 1초, 가상 스레드 1초 / WebFlux 이벤트 루프 2개 1초 |
| | 2 이벤트 루프 | 1 | 논블로킹과 블로킹 비교 | 요청 6개: 논블로킹 1초, 블로킹 3~4초 |
| | 3 Mono와 Flux | 2 | Mono의 실행 시점 | 구독 전 0번, 두 번 구독하면 2번 실행 |
| | | 3 | Flux로 결과를 하나씩 보내기 | 0.5초마다 1건씩 도착 (SSE) |
| | 4 연산자 | 4 | 주요 연산자 | map, filter, flatMap, zip, onErrorResume |
| | 5 계층별 코드 비교 | - | Spring MVC와 WebFlux 코드 | |
| | 6 블로킹 코드 다루기 | 5 | Mono를 실행하는 스레드 | 스레드를 바꾸는 연산자가 없으면 이벤트 루프가 끝까지 실행 |
| | | 6 | 블로킹 코드를 다른 스레드로 옮기기 | boundedElastic 스레드가 대신 멈춰서 1초 |
| | 7 언제 사용될까 | - | Spring MVC, Node.js, HTTP 버전 | |
| | 8 심화: 동시에 실행할 개수 | 7 | 동시에 호출하는 개수 조절 | concatMap 6초, flatMap 1초, flatMap(…, 2) 3초 |
| | 9 심화: 백프레셔 | 8 | 넘친 데이터를 처리하는 방법 비교 | 정하지 않으면 오류, Drop·Latest는 건너뜀 |
| | 10 심화: 시간 제한과 재시도 | 9 | 외부 API의 실패와 응답 지연 처리 | timeout, retryWhen, onErrorResume |
| | 11 심화: 요청 정보 전달과 테스트 | 10 | ThreadLocal과 Context 비교 | ThreadLocal은 비고 Context는 남음 |
| ② HTTP/2 | 1 왜 필요할까 | 1 | 요청 12개 동시 전송 | HTTP/1.1: 연결 6개, 2초 / HTTP/2: 연결 1개, 1초 |
| | 2 연결 맺기 | 2 | 연결에 사용된 HTTP 버전 확인 | 컨트롤러는 같고, 연결을 맺을 때 버전이 정해짐 |
| | 3 WebFlux에서 쓸 때 | 3 | HTTP/2에서 블로킹이 미치는 영향 | HTTP/1.1: 3~4초 / HTTP/2: 6초 |
| | | 4 | HTTP/2에서 논블로킹으로 처리하기 | 연결이 1개여도 1초 |
| | 4 심화 | 5 | 동시 요청 100개 제한 확인 | 100개는 1초, 101개는 2초 |
| ③ HTTP/3 | 1 왜 필요할까 | 1 | 패킷 손실이 미치는 영향 (시뮬레이션) | HTTP/2는 모든 요청, HTTP/3는 그 요청만 기다림 |
| | 2 연결 맺기 | 2 | 서버가 HTTP/3 지원을 알리는 방법 | `alt-svc` 응답 헤더 |
| | | 3 | 브라우저가 사용하는 HTTP 버전 확인 | 직접 만든 인증서라 보통 HTTP/2 |
| | 3 WebFlux에서 쓸 때 | 4 | HTTP/3 요청을 처리하는 이벤트 루프 확인 | 연결이 6개여도 이벤트 루프 1개 → 블로킹 6초 |
| | 4 심화 | 5 | 첫 응답까지 걸리는 시간 (계산) | TCP + TLS: 왕복 3번, QUIC: 2번, 0-RTT: 1번 |
| ④ 실전 | 1 DB와 트랜잭션 | 1 | 트랜잭션이 있을 때와 없을 때 | 트랜잭션이 없으면 실패한 주문이 DB에 남음 |
| | 2 연결 풀 | 2 | 연결 풀의 크기에 따른 차이 | 요청 12개: 연결 4개 3초, 12개 1초, 1.5초까지만 대기하면 4개 실패 |
| | 3 외부 API 오류 처리 | 3 | 외부 API가 실패하는 네 가지 경우 | 응답 지연, 404, 500, 연결 거절 |
| | 4 입력값 검증과 예외 처리 | 4 | 여러 가지 주문 요청 보내기 | 201, 400, 404, 409와 ProblemDetail |
| | 5 오류 로그 읽기 | 5 | checkpoint가 있을 때와 없을 때의 오류 로그 | checkpoint가 있어야 실패한 작업을 알 수 있음 |
| | 6 멈춘 이벤트 루프 찾기 | 6 | 멈춘 이벤트 루프가 실행하던 코드 찾기 | 파일과 줄 번호까지 나옴 |
| | 7 부하 테스트와 지표 | 7 | 사용자가 늘어날 때의 변화 | 200명일 때 정상 코드는 1초에 약 1,900개, 0.01초 블로킹이 있으면 약 170개 |
| | | 8 | 실제 지표 조회 | Actuator |
| | 8 요청 추적 로그 | 9 | 스레드가 바뀐 뒤의 요청 번호 | Context에 넣은 번호는 로그에 계속 남음 |
| | 9 보안과 종료 | - | 로그인과 권한, 종료 방법, 배포 전 확인 목록 | |

이벤트 루프 스레드를 2개로 제한해서(`StudyApplication`) 블로킹의 영향이 잘 보이게 했습니다.

## 포트
| 포트 | 용도 |
|---|---|
| `server.port` (기본 8085) | ① WebFlux와 ④ 실전 화면, HTTP/1.1 |
| 8002 TCP | HTTPS + HTTP/2 (② ③ 화면) |
| 8002 UDP | HTTP/3 (QUIC) |
| 8003 TCP | HTTPS + HTTP/1.1 전용 (HTTP/2와 비교용) |
| 8001 / 8004 | 요청 현황판 방송 (HTTP 화면용 / HTTPS 화면용) |

실험 0의 비교용 Tomcat은 서버 안에서만 부르므로 localhost에만 열고, 포트 번호는 운영체제가 정합니다.

원격 PC에서 접속하면 방화벽에서 위 포트를 열어야 할 수 있습니다 (Ubuntu: `sudo ufw allow 8002` 등, 8002은 UDP도).
포트는 `application.properties`의 `study.*`에서 바꿉니다.

## 인증서 (HTTP/2·3용)
- 브라우저는 HTTPS에서만 HTTP/2·3를 쓰므로 **자체 서명 인증서**가 필요합니다.
- **서버가 시작할 때 `certs/`에 인증서가 없으면 `scripts/make-cert.sh`(openssl)로 자동으로 만듭니다.** 다른 PC에서 pull 받아도 처음 실행 때 그 PC용으로 만들어집니다.
- `certs/`는 git에 올리지 않습니다. 이 PC의 IP가 인증서에 들어가기 때문입니다.
- 시작 로그에 **"인증서에 이 PC의 IP가 없습니다"** 또는 **"만료됐습니다"** 경고가 나오면 `certs/` 폴더를 지우고 다시 켜세요.
- 처음 HTTPS 화면을 열면 브라우저 경고가 뜹니다 → **고급 → 계속**. ② ③ 화면의 "준비 점검"이 수락이 필요한 포트를 알려 줍니다.

## 로그
- 콘솔과 `logs/webflux-study.log`에 함께 남습니다. 실시간으로 보기: `tail -f logs/webflux-study.log`
- 서버 시작, 경고, 오류와 ④ 실전 실험 9의 로그가 남습니다. `[ ]` 안의 요청 번호로 한 요청의 로그만 찾을 수 있습니다.
- 요청의 흐름은 화면의 요청 현황판과 네트워크 바에서 봅니다.
- 10MB가 넘거나 날짜가 바뀌면 파일을 나누고, 7일이 지나면 지웁니다. `logs/`는 git에 올리지 않습니다.

## 구성
- `lab` 패키지: 실험 API
  - `LabController`: ① 실험 1~6 (`/api/*`)
  - `CompareController`: ① 실험 0 (`/api/compare/*`)
  - `AdvancedController`: ① 실험 7~10, 심화 (`/api/advanced/*`)
  - `ProtocolController`: ② ③ 실험 (`/api/proto/*`), HTTP/3 자기 호출 클라이언트
- `monitor` 패키지: 요청 현황판
  - `MonitorHub`, `MonitorFilter`: 요청 단계를 현황판으로 방송
  - `SeenByServerFilter`: 서버가 본 연결 번호와 요청 헤더를 응답 헤더로 돌려줌 (네트워크 바용)
- `server` 패키지: 추가 서버
  - `ProtocolServers`: HTTP/2·HTTP/1.1+TLS·HTTP/3 서버와 현황판 방송 서버를 추가로 띄움, 인증서 자동 생성·점검
- `order` 패키지: ④ 실전의 주문 API (R2DBC, 메모리 DB H2)
- `practice` 패키지: ④ 실전의 실험 API (`/api/practice/*`)와 요청 번호
- `study.mvc` 패키지: 실험 0의 비교용 Spring MVC 서버 (Tomcat)
- `static/index.html`·`webflux-2~11.html`, `http2*.html`, `http3*.html`: 단계별 화면 / `practice*.html`: ④ 실전 화면 / `webflux.js`, `http2.js`, `http3.js`, `practice.js`: 실험 버튼 / `factory.js`: 요청 현황판 / `network.js`: 네트워크 바 / `tooltip.js`: 시간 막대 툴팁 / `code.js`: 예제 코드 색칠 / `diagram.js`: 시퀀스 다이어그램·플로우차트 / `nav.js`: 메뉴와 목차 / `common.css`: 다크 테마
- `docs/학습가이드.md`: 개념 설명
- `docs/결정기록.md`: 결정 이유와 기각한 대안
- 테스트 (`./gradlew test`)
  - `ExerciseTest`: StepVerifier 예제 (빠름, 서버 없음)
  - `ThreadIntegrationTest`: 실제 서버로 스레드 확인
  - `AdvancedIntegrationTest`: ① 실험 0, 7~10 확인
  - `PracticeIntegrationTest`: ④ 실전 확인
  - `ProtocolIntegrationTest`: 인증서 자동 생성, HTTP/2 연결 1개·블로킹 몰림, HTTP/3 응답, 현황판 방송 순서 (openssl 없으면 건너뜀)

## 필요
- **JDK 25** (`run.command`가 25로 고정. Gradle 9.2.1 wrapper 사용)
- 테스트를 직접 돌릴 때도 25로: `JAVA_HOME=<JDK25 경로> ./gradlew test` (맥: `$(/usr/libexec/java_home -v 25)`, Ubuntu: `/usr/lib/jvm/java-25-openjdk-amd64`)
- macOS 또는 Linux(Ubuntu). JDK 25 설치: `sudo apt install openjdk-25-jdk`
- **openssl** (HTTP/2·3 인증서용. 없으면 ① 화면만 동작)
- 브라우저가 자동으로 안 열리면(서버 환경 등) 터미널에 나온 주소를 직접 여세요
- 첫 실행은 인터넷 연결
