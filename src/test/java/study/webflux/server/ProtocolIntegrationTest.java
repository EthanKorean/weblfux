package study.webflux.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import com.fasterxml.jackson.databind.ObjectMapper;

import io.netty.handler.ssl.util.InsecureTrustManagerFactory;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.netty.http.Http11SslContextSpec;
import reactor.netty.http.Http2SslContextSpec;
import reactor.netty.http.HttpProtocol;
import reactor.netty.http.client.HttpClient;
import reactor.netty.resources.ConnectionProvider;
import reactor.netty.resources.LoopResources;
import study.webflux.monitor.MonitorHub;

/**
 * HTTP/2·HTTP/3 화면(http2*.html, http3*.html)이 말하는 내용을 실제 서버로 확인합니다.
 * 포트는 모두 0(남는 포트)이라 실행 중인 앱과 겹치지 않습니다. openssl이 없으면 건너뜁니다.
 */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT, properties = {
        "study.tls.h2-port=0", "study.tls.h1-port=0",
        "study.monitor.port=0", "study.monitor.tls-port=0"})
class ProtocolIntegrationTest {

    static {
        // 서버 이벤트 루프 2개 (ThreadIntegrationTest와 같은 값. 먼저 초기화한 쪽이 정함)
        System.setProperty("reactor.netty.ioWorkerCount", "2");
    }

    // 클라이언트는 서버와 다른 스레드를 쓴다 (서버가 블로킹돼도 클라이언트는 멈추지 않게)
    static final LoopResources CLIENT_LOOPS = LoopResources.create("test-client", 2, true);
    static final ObjectMapper JSON = new ObjectMapper();

    // 인증서가 아직 없는 빈 폴더를 준다 → 서버가 시작하면서 scripts/make-cert.sh로 만들어야 함
    static Path certDir;

    @BeforeAll
    static void needOpenssl() throws Exception {
        boolean openssl = new ProcessBuilder("sh", "-c", "command -v openssl")
                .start().waitFor() == 0;
        assumeTrue(openssl, "openssl이 없어 HTTP/2·3 테스트를 건너뜀");
    }

    @DynamicPropertySource
    static void certDir(DynamicPropertyRegistry registry) throws Exception {
        certDir = Files.createTempDirectory("study-cert").resolve("certs");
        registry.add("study.tls.cert-dir", () -> certDir.toString());
    }

    @AfterAll
    static void disposeClientLoops() {
        CLIENT_LOOPS.disposeLater().block(Duration.ofSeconds(5));
    }

    @Autowired
    ProtocolServers servers;

    @Autowired
    MonitorHub hub;

    @LocalServerPort
    int mainPort;

    record Seen(String protocol, int clientPort, String receivedBy, String finishedBy) {}

    private HttpClient h2Client() {
        return HttpClient.create(ConnectionProvider.create("h2-test", 1))
                .runOn(CLIENT_LOOPS)
                .protocol(HttpProtocol.H2)
                .secure(spec -> spec.sslContext(Http2SslContextSpec.forClient()
                        .configure(b -> b.trustManager(InsecureTrustManagerFactory.INSTANCE))));
    }

    private List<Seen> callAll(HttpClient client, String url, int times) {
        return Flux.range(1, times)
                .flatMap(n -> client.get().uri(url).responseSingle((res, body) -> body.asString()))
                .map(ProtocolIntegrationTest::read)
                .collectList()
                .block(Duration.ofSeconds(20));
    }

    private static Seen read(String json) {
        try {
            return JSON.readValue(json, Seen.class);
        } catch (Exception e) {
            throw new IllegalStateException(json, e);
        }
    }

    private static Set<Integer> ports(List<Seen> list) {
        return list.stream().map(Seen::clientPort).collect(Collectors.toSet());
    }

    // 다른 PC에서 pull 받아 처음 실행해도 인증서가 자동으로 생기는지
    @Test
    void 인증서가_없으면_시작할_때_자동으로_만든다() {
        assertThat(certDir.resolve("server.crt")).exists();
        assertThat(certDir.resolve("server.key")).exists();
        assertThat(servers.h2Port()).isPositive();
        assertThat(servers.problem()).isNull();
    }

    // HTTP/2 실험 1: 연결 하나에 여러 요청을 동시에 (멀티플렉싱)
    @Test
    void HTTP2는_연결_하나로_동시에_처리한다() {
        long start = System.nanoTime();
        List<Seen> seen = callAll(h2Client(),
                "https://localhost:" + servers.h2Port() + "/api/proto/delay", 6);
        double seconds = (System.nanoTime() - start) / 1e9;

        assertThat(seen).hasSize(6).allMatch(s -> s.protocol().equals("HTTP/2.0"));
        assertThat(ports(seen)).hasSize(1);          // 연결 1개
        assertThat(seconds).isLessThan(2.5);          // 1초짜리 6개가 동시에
    }

    // HTTP/2 실험 3: 연결 하나 = 이벤트 루프 하나. 블로킹이 한 루프에 몰림
    @Test
    void HTTP2_블로킹은_이벤트루프_하나에_몰린다() {
        long start = System.nanoTime();
        List<Seen> seen = callAll(h2Client(),
                "https://localhost:" + servers.h2Port() + "/api/proto/blocking", 3);
        double seconds = (System.nanoTime() - start) / 1e9;

        assertThat(seen).hasSize(3);
        assertThat(seen.stream().map(Seen::receivedBy).collect(Collectors.toSet())).hasSize(1);
        assertThat(seconds).isGreaterThan(2.8);       // 1초씩 차례로 3번
    }

    // HTTP/2 실험 2: 같은 컨트롤러라도 입구(포트)가 HTTP 버전을 정함
    @Test
    void HTTP11_전용_서버는_HTTP11로_받는다() {
        HttpClient h1 = HttpClient.create(ConnectionProvider.newConnection())
                .runOn(CLIENT_LOOPS)
                .secure(spec -> spec.sslContext(Http11SslContextSpec.forClient()
                        .configure(b -> b.trustManager(InsecureTrustManagerFactory.INSTANCE))));
        List<Seen> seen = callAll(h1,
                "https://localhost:" + servers.h1Port() + "/api/proto/whoami", 1);
        assertThat(seen.get(0).protocol()).isEqualTo("HTTP/1.1");
    }

    // HTTP/3 실험 4: 서버 안 HTTP/3 클라이언트가 UDP로 보내고, 서버가 HTTP/3로 받음.
    // UDP 소켓 하나라서 연결이 여러 개여도 이벤트 루프 하나가 모두 받음
    @Test
    void HTTP3_요청은_UDP_소켓을_맡은_이벤트루프_하나가_받는다() throws Exception {
        assertThat(servers.h3Port()).as("HTTP/3 서버: " + servers.problem()).isPositive();
        HttpClient plain = HttpClient.create(ConnectionProvider.newConnection())
                .runOn(CLIENT_LOOPS);
        String json = plain.get()
                .uri("http://localhost:" + mainPort + "/api/proto/h3-self-test?count=3")
                .responseSingle((res, body) -> body.asString())
                .block(Duration.ofSeconds(20));
        var result = JSON.readTree(json);

        assertThat(result.get("clientProtocol").asText()).isEqualTo("HTTP/3.0");
        List<String> protocols = new ArrayList<>();
        Set<String> receivers = new java.util.HashSet<>();
        result.get("seenByServer").forEach(s -> {
            protocols.add(s.get("protocol").asText());
            receivers.add(s.get("receivedBy").asText());
        });
        assertThat(protocols).hasSize(3).containsOnly("HTTP/3.0");
        assertThat(receivers).hasSize(1);
    }

    // 요청 현황판: 논블로킹 요청 하나의 단계가 순서대로 방송되는지
    @Test
    void 현황판은_요청의_단계를_순서대로_방송한다() {
        List<MonitorHub.Event> events = new ArrayList<>();
        var subscription = hub.events().filter(e -> "t1".equals(e.run())).subscribe(events::add);
        try {
            HttpClient plain = HttpClient.create(ConnectionProvider.newConnection())
                .runOn(CLIENT_LOOPS);
            plain.get()
                .uri("http://localhost:" + mainPort + "/api/non-blocking?run=t1&n=1")
                    .responseSingle((res, body) -> body.asString())
                    .block(Duration.ofSeconds(10));
            Mono.delay(Duration.ofMillis(200)).block();   // done은 응답을 보낸 직후에 방송됨
        } finally {
            subscription.dispose();
        }
        assertThat(events).extracting(MonitorHub.Event::stage)
                .containsExactly("received", "waiting", "resumed", "done");
        assertThat(events.get(0).thread()).contains("http-");          // 이벤트 루프가 받고
        assertThat(events.get(2).thread()).startsWith("parallel");     // 타이머 스레드가 깨움
    }
}
