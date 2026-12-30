package study.webflux.lab;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.web.reactive.function.client.WebClient;
import study.webflux.monitor.SeenByServerFilter;

/** WebFlux 실험 0과 심화(8~11단계) 화면이 말하는 내용을 실제 서버로 확인합니다. */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT,
        properties = {"study.tls.enabled=false", "study.monitor.port=0"})
class AdvancedIntegrationTest {

    // 이벤트 루프 수는 JVM에서 처음 한 번만 정해진다. 어느 테스트가 먼저 실행돼도 2개가 되게 한다
    static {
        System.setProperty("reactor.netty.ioWorkerCount", "2");
    }

    @LocalServerPort
    int port;

    WebClient client;

    @BeforeEach
    void setUp() {
        client = WebClient.create("http://localhost:" + port + "/api/advanced");
    }

    private <T> T get(String path, Class<T> type) {
        return client.get().uri(path).retrieve().bodyToMono(type).block(Duration.ofSeconds(15));
    }

    // 실험 0
    @ParameterizedTest
    @CsvSource({"mvc-4,3,4,4", "mvc-12,1,12,12", "mvc-virtual,1,12,12", "webflux,1,2,0"})
    void MVC는_동시_요청만큼_스레드가_필요하고_WebFlux는_2개로_처리한다(
            String server, int seconds, int threads, int blocked) {
        CompareController.Compared r = WebClient.create("http://localhost:" + port)
                .get().uri("/api/compare/" + server)
                .retrieve().bodyToMono(CompareController.Compared.class)
                .block(Duration.ofSeconds(15));
        assertThat(r.elapsedMs()).isBetween(seconds * 1000L - 50, seconds * 1000L + 900);
        assertThat(r.threads()).isEqualTo(threads);
        assertThat(r.blocked()).isEqualTo(blocked);
    }

    // 실험 7
    @ParameterizedTest
    @CsvSource({"concatMap,6", "flatMap,1", "flatMap2,3", "flatMapSequential2,3"})
    void 연산자에_따라_동시에_호출하는_개수가_다르다(String operator, int seconds) {
        AdvancedController.FanOut r = get("/fan-out/" + operator, AdvancedController.FanOut.class);
        assertThat(r.elapsedMs()).isBetween(seconds * 1000L - 50, seconds * 1000L + 900);
        assertThat(r.order()).containsExactlyInAnyOrder(1, 2, 3, 4, 5, 6);
        if (!operator.startsWith("flatMap") || operator.contains("Sequential")) {
            assertThat(r.order()).isSorted();
        }
    }

    // 실험 8
    @Test
    void 받는_쪽이_느리면_넘친_데이터를_어떻게_할지_정해야_한다() {
        assertThat(get("/backpressure/none", AdvancedController.Pressure.class).error())
                .contains("lack of requests");
        for (String mode : new String[] {"drop", "latest"}) {
            AdvancedController.Pressure r = get("/backpressure/" + mode,
                AdvancedController.Pressure.class);
            assertThat(r.error()).isNull();
            assertThat(r.handled()).hasSize(5);
            assertThat(r.made()).isGreaterThan(20);
        }
    }

    // 실험 9
    @Test
    void 재시도해서_성공하거나_정해_둔_값을_쓴다() {
        AdvancedController.Retried flaky = get("/retry/flaky", AdvancedController.Retried.class);
        assertThat(flaky.attempts()).hasSize(3);
        assertThat(flaky.result()).isEqualTo("배송 중");
        AdvancedController.Retried hang = get("/retry/hang", AdvancedController.Retried.class);
        assertThat(hang.attempts()).hasSize(4);
        assertThat(hang.result()).isEqualTo("조회 실패");
    }

    // 실험 10
    @Test
    void 스레드가_바뀌면_ThreadLocal은_비고_Context는_남는다() {
        AdvancedController.Carried r = get("/context", AdvancedController.Carried.class);
        assertThat(r.readThread()).isNotEqualTo(r.setThread());
        assertThat(r.threadLocal()).isNull();
        assertThat(r.context()).isEqualTo("kim");
    }

    // 네트워크 바
    @Test
    void 서버가_본_연결과_헤더를_돌려주되_비밀_값은_숨긴다() {
        String header = client.get().uri("/context")
                .header("X-Test", "1+1")
                .header("Cookie", "id=hidden1")
                .header("X-Api-Key", "hidden2")
                .retrieve().toBodilessEntity().block(Duration.ofSeconds(5))
                .getHeaders().getFirst(SeenByServerFilter.HEADER);
        String json = URLDecoder.decode(header, StandardCharsets.UTF_8);
        assertThat(json).containsPattern("\"clientPort\":[1-9]")
                .contains("X-Test", "1+1", "X-Api-Key", "(값 숨김)")
                .doesNotContain("hidden");
    }
}
