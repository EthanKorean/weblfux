package study.webflux.practice;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.reactive.server.WebTestClient;

import study.webflux.order.Order;

/** ④ 실전 화면이 말하는 내용을 실제 서버로 확인합니다. */
@ExtendWith(OutputCaptureExtension.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT,
        properties = {"study.tls.enabled=false", "study.monitor.port=0"})
class PracticeIntegrationTest {

    // 이벤트 루프 수는 JVM에서 처음 한 번만 정해진다. 어느 테스트가 먼저 실행돼도 2개가 되게 한다
    static {
        System.setProperty("reactor.netty.ioWorkerCount", "2");
    }

    @LocalServerPort
    int port;

    WebTestClient client;

    @BeforeEach
    void setUp() {
        client = WebTestClient.bindToServer()
                .baseUrl("http://localhost:" + port)
                .responseTimeout(Duration.ofSeconds(15))
                .build();
    }

    private <T> T get(String path, Class<T> type) {
        return client.get().uri("/api/practice" + path).exchange()
                .expectStatus().isOk()
                .expectBody(type).returnResult().getResponseBody();
    }

    // 실험 1
    @ParameterizedTest
    @CsvSource({"on,0", "off,1"})
    void 트랜잭션이_있어야_실패한_주문이_취소된다(String mode, int left) {
        PracticeController.Placed r = client.post().uri("/api/practice/transaction/" + mode)
                .exchange()
                .expectBody(PracticeController.Placed.class).returnResult().getResponseBody();
        assertThat(r.error()).contains("재고가 부족합니다");
        assertThat(r.left()).isEqualTo(left);
    }

    // 실험 2
    @ParameterizedTest
    @CsvSource({"4,3,0", "12,1,0", "4-timeout,2,4"})
    void 연결_풀의_크기만큼만_동시에_보낸다(String pool, int seconds, int failed) {
        OutboundController.Pooled r = get("/pool/" + pool, OutboundController.Pooled.class);
        assertThat(r.elapsedMs()).isBetween(seconds * 1000L - 50, seconds * 1000L + 900);
        assertThat(r.failed()).isEqualTo(failed);
        assertThat(r.error()).isEqualTo(failed == 0 ? null : "PoolAcquireTimeoutException");
    }

    // 실험 3
    @ParameterizedTest
    @CsvSource({
            "slow,ReadTimeoutException,배송 조회 실패",
            "404,DeliveryNotFoundException,배송 정보 없음",
            "500,DeliveryFailedException,배송 조회 실패",
            "refused,ConnectException,배송 조회 실패"})
    void 외부_API의_실패를_종류별로_처리한다(String kind, String exception, String handled) {
        OutboundController.Outcome r = get("/outbound/" + kind, OutboundController.Outcome.class);
        assertThat(r.exception()).contains(exception);
        assertThat(r.handled()).isEqualTo(handled);
        assertThat(r.elapsedMs()).isLessThan(900);
    }

    // 실험 4
    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "{\"product\":\"키보드\",\"quantity\":2}|201",
            "{\"product\":\" \",\"quantity\":0}|400",
            "{\"product\":|400",
            "{\"product\":\"키보드\",\"quantity\":1.9}|400",
            "{\"product\":\"없는 상품\",\"quantity\":1}|400",
            "{\"product\":\"한정판 마우스\",\"quantity\":1}|409"})
    void 주문_요청에_알맞은_상태_코드로_응답한다(String body, int status) {
        placeOrder(body).expectStatus().isEqualTo(status);
    }

    @Test
    void 저장한_주문을_조회하고_없는_주문은_404로_응답한다() {
        Order saved = placeOrder("{\"product\":\"키보드\",\"quantity\":2}")
                .expectBody(Order.class).returnResult().getResponseBody();
        client.get().uri("/api/orders/" + saved.id()).exchange()
                .expectStatus().isOk()
                .expectBody(Order.class).isEqualTo(saved);
        client.get().uri("/api/orders/999999").exchange().expectStatus().isNotFound()
                .expectBody().jsonPath("$.detail").isEqualTo("999999번 주문이 없습니다");
    }

    @Test
    void 상품_이름이_DB_칸보다_길면_400으로_응답한다() {
        placeOrder("{\"product\":\"" + "가".repeat(51) + "\",\"quantity\":1}")
                .expectStatus().isBadRequest()
                .expectBody().jsonPath("$.fields.product").exists();
    }

    @Test
    void JSON이_아닌_요청은_415로_응답한다() {
        client.post().uri("/api/orders")
                .contentType(MediaType.TEXT_PLAIN)
                .bodyValue("키보드 2개")
                .exchange()
                .expectStatus().isEqualTo(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    }

    private WebTestClient.ResponseSpec placeOrder(String body) {
        return client.post().uri("/api/orders")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(body)
                .exchange();
    }

    @ParameterizedTest
    @ValueSource(strings = {"/pool/x", "/outbound/x", "/trace/x", "/load/x?users=1"})
    void 없는_실험은_404로_응답한다(String path) {
        client.get().uri("/api/practice" + path).exchange().expectStatus().isNotFound();
    }

    // 실험 5
    @Test
    void checkpoint가_있어야_오류_로그에서_위치를_알_수_있다() {
        String plain = String.join("\n", get("/trace/plain", String[].class));
        String checkpoint = String.join("\n", get("/trace/checkpoint", String[].class));
        assertThat(plain).contains("TimeoutException").doesNotContain("study.");
        assertThat(checkpoint).contains("주문 3번의 배송 조회");
    }

    // 실험 6
    @Test
    void 멈춘_이벤트_루프가_실행하던_코드를_찾는다() {
        assertThat(get("/blocked-thread", PracticeController.Blocked.class).loops())
                .anySatisfy(loop -> assertThat(loop.where()).contains("LabController.java"));
    }

    // 처리하지 못한 오류의 로그에도 번호가 있어야 한다
    @Test
    void 서버_오류_로그에도_요청_번호가_남는다(CapturedOutput output) {
        client.get().uri("/api/practice/delivery/500").header("X-Request-Id", "error-1")
                .exchange().expectStatus().is5xxServerError();
        assertThat(output.getOut().lines().filter(line -> line.contains("500 Server Error")))
                .anyMatch(line -> line.contains("[error-1]"));
    }

    // 실험 7
    @Test
    void 이벤트_루프를_멈추면_사용자가_많을_때_처리량이_떨어진다() {
        LoadController.Load good = get("/load/good?users=200", LoadController.Load.class);
        LoadController.Load blocking =
                get("/load/blocking?users=200", LoadController.Load.class);
        assertThat(good.failed() + blocking.failed()).isZero();
        // 정상 코드의 처리량은 PC 상태에 따라 달라지지만, 멈추는 코드의 한계는 정해져 있다:
        // 이벤트 루프 2개 × 1초에 100번(0.01초씩)
        assertThat(blocking.perSecond()).isLessThanOrEqualTo(200);
        assertThat(good.perSecond()).isGreaterThan(blocking.perSecond());
        assertThat(good.p50()).isLessThan(blocking.p50());
    }

    // 실험 9
    @Test
    void Context에_넣은_요청_번호는_스레드가_바뀌어도_로그에_남는다() {
        PracticeController.LogLine[] lines = client.get().uri("/api/practice/log")
                .header("X-Request-Id", "test-1")
                .exchange()
                .expectHeader().valueEquals("X-Request-Id", "test-1")
                .expectBody(PracticeController.LogLine[].class).returnResult().getResponseBody();
        assertThat(lines[0].thread()).isNotEqualTo(lines[1].thread());
        assertThat(lines[0].plain()).isEqualTo("test-1");
        assertThat(lines[1].plain()).isNull();
        assertThat(lines[1].propagated()).isEqualTo("test-1");
    }
}
