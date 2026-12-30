package study.webflux.lab;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.client.reactive.ReactorClientHttpConnector;
import org.springframework.web.reactive.function.client.WebClient;

import reactor.core.publisher.Flux;
import reactor.netty.http.client.HttpClient;
import reactor.netty.resources.ConnectionProvider;
import reactor.netty.resources.LoopResources;

/**
 * 실제 서버(Netty)를 띄워서 어느 스레드가 일하는지 확인합니다. 화면의 실험 1·6이 말하는 내용
 * 그대로입니다.
 * 클라이언트는 서버와 다른 스레드 풀을 써야 합니다. 같은 풀(2개)을 쓰면 서버가 블로킹될 때
 * 클라이언트도 멈춥니다.
 */
// HTTP/2·3 서버(고정 포트 8002 등)는 이 테스트와 상관없어 끄고, 현황판 방송은 남는 포트를 쓴다
// (실행 중인 앱과 포트가 겹치지 않게)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT,
        properties = {"study.tls.enabled=false", "study.monitor.port=0"})
class ThreadIntegrationTest {

    static {
        // reactor-netty가 처음 초기화되기 전에, 서버·클라이언트 생성보다 먼저 설정해야 함 (아래
        // 필드보다 위에 둘 것)
        System.setProperty("reactor.netty.ioWorkerCount", "2");
    }

    // 클라이언트는 서버와 다른 스레드 풀 + 연결 재사용 없음(매 요청 새 연결)으로
    // 고정해 결과가 흔들리지 않게 함
    static final LoopResources CLIENT_LOOPS = LoopResources.create("test-client", 2, true);

    @LocalServerPort
    int port;

    WebClient client;

    @AfterAll
    static void disposeClientLoops() {
        CLIENT_LOOPS.disposeLater().block(Duration.ofSeconds(5));
    }

    @BeforeEach
    void setUp() {
        HttpClient http = HttpClient.create(ConnectionProvider.newConnection()).runOn(CLIENT_LOOPS);
        client = WebClient.builder()
                .baseUrl("http://localhost:" + port)
                .clientConnector(new ReactorClientHttpConnector(http))
                .build();
    }

    private Flux<LabController.Result> call(String path, int times) {
        return Flux.range(1, times)
                .flatMap(n -> client.get().uri("/api/" + path).retrieve()
                        .bodyToMono(LabController.Result.class));
    }

    private List<LabController.Result> callAll(String path, int times) {
        return call(path, times).collectList().block(Duration.ofSeconds(15));
    }

    /** 결과가 비어 있으면 반복문 안의 검증이 실행되지 않아 통과해 버리므로 먼저 막음 */
    private static List<LabController.Result> nonEmpty(List<LabController.Result> list) {
        assertThat(list).isNotEmpty();
        return list;
    }

    // 실험 1-A: 이벤트 루프 스레드가 받아서 그 스레드에서 그대로 멈췄다가 끝남
    @Test
    void 블로킹은_이벤트루프_스레드에서_끝남() {
        for (LabController.Result r : nonEmpty(callAll("blocking", 1))) {
            assertThat(r.receivedBy()).contains("http-");
            assertThat(r.finishedBy()).isEqualTo(r.receivedBy());
        }
    }

    // 이 프로젝트의 전제: 이벤트 루프 스레드는 정확히 2개
    @Test
    void 동시_요청_6개는_스레드_2개가_나눠_받음() {
        List<LabController.Result> results = callAll("blocking", 6);
        assertThat(results).hasSize(6);
        Set<String> threads = results.stream()
                .map(LabController.Result::receivedBy).collect(Collectors.toSet());
        assertThat(threads).hasSize(2);
    }

    // 실험 1-B: 예약 후 타이머(parallel) 스레드가 이어받음
    @Test
    void 논블로킹은_타이머_스레드가_이어받음() {
        for (LabController.Result r : nonEmpty(callAll("non-blocking", 1))) {
            assertThat(r.receivedBy()).contains("http-");
            assertThat(r.finishedBy()).startsWith("parallel");
        }
    }

    // 실험 6: subscribeOn(boundedElastic)을 빼면 이 테스트가 실패함
    @Test
    void offload는_boundedElastic이_이어받음() {
        for (LabController.Result r : nonEmpty(callAll("offload", 1))) {
            assertThat(r.receivedBy()).contains("http-");
            assertThat(r.finishedBy()).startsWith("boundedElastic");
        }
    }
}
