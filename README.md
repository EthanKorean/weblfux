# WebFlux 스터디

Spring WebFlux를 직접 돌려 보며 익히는 **스터디용** 프로젝트.

## 시작
1. `./run.command` → 실험 화면 (http://localhost:8085)
2. [학습 가이드](docs/학습가이드.md) 순서대로 진행

코딩 없이 화면에서 예상 → 클릭 → 확인하는 방식. 시간이 없으면 **실험 4 → 5**부터.

## 실험
| # | 주제 | 볼 것 |
|---|---|---|
| 1 | Mono | 가벼운 작업은 요청을 받은 스레드가 그대로 끝냄 |
| 2 | Flux | 0.5초마다 하나씩 도착(SSE) |
| 3 | 구독 | 구독해야 실행됨 |
| 4 | 블로킹 vs 논블로킹 | 요청 6개 동시 전송, 예상 시간 입력 후 비교, 스레드별 처리 현황 |
| 5 | boundedElastic | 블로킹 코드를 별도 풀로 분리 |
| 6 | 연산자 | map, filter, flatMap, zip, onErrorResume |

이벤트 루프 스레드를 2개로 제한해서(`StudyApplication`) 블로킹의 영향이 잘 보이게 했습니다.

## 구성
- `LabController.java`: 실험 API (`/api/*`)
- `static/index.html`: 실험 화면
- `docs/학습가이드.md`: 개념 설명
- `ExerciseTest.java`: StepVerifier 예제 (빠름, 서버 없음)
- `ThreadIntegrationTest.java`: 실제 서버를 띄워 스레드를 확인 (약 10초, 포트 자동 선택)
- 둘 다 `./gradlew test`로 실행

## 필요
- **JDK 17** (`run.command`가 17로 고정. JDK 25는 Gradle 8.14가 지원하지 않음)
- 테스트를 직접 돌릴 때도 17로: `JAVA_HOME=<JDK17 경로> ./gradlew test` (맥: `$(/usr/libexec/java_home -v 17)`, Ubuntu: `/usr/lib/jvm/java-17-openjdk-amd64`)
- macOS 또는 Linux(Ubuntu). JDK 17 설치: `sudo apt install openjdk-17-jdk`
- 브라우저가 자동으로 안 열리면(서버 환경 등) 터미널에 나온 주소를 직접 여세요
- 첫 실행은 인터넷 연결
