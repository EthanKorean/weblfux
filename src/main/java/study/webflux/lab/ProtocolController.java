package study.webflux.lab;

import static java.nio.charset.StandardCharsets.UTF_8;

import java.net.URLEncoder;
import java.time.Duration;
import java.util.List;

import org.springframework.core.env.Environment;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ServerWebExchange;

import com.fasterxml.jackson.databind.ObjectMapper;

import io.netty.handler.ssl.util.InsecureTrustManagerFactory;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.netty.http.Http3SslContextSpec;
import reactor.netty.http.HttpProtocol;
import reactor.netty.http.client.HttpClient;
import reactor.netty.resources.LoopResources;
import study.webflux.monitor.MonitorFilter;
import study.webflux.monitor.MonitorHub;
import study.webflux.server.ProtocolServers;

/**
 * HTTP/2·HTTP/3 실험 API. http2.js, http3.js가 부른다.
 * 비교용 HTTP/1.1 서버(다른 포트)에서도 부를 수 있도록 CORS를 연다.
 * exposedHeaders: 다른 포트에서 받은 응답 헤더도 네트워크 바가 읽을 수 있게 한다.
 */
@RestController
@RequestMapping("/api/proto")
@CrossOrigin(origins = "*", exposedHeaders = "*")
public class ProtocolController {

    /**
     * protocol: 서버가 본 HTTP 버전, clientPort: 요청이 들어온 연결의 클라이언트 쪽 포트.
     * 연결(TCP·QUIC)마다 클라이언트 포트가 다르므로, 서로 다른 clientPort 개수 = 사용한 연결 개수.
     */
    public record Seen(String protocol, int clientPort, String receivedBy, String finishedBy) {}

    public record Info(int mainPort, int h2Port, int h1Port, int h3Port,
                       int monitorPort, int monitorTlsPort, String problem) {}

    public record SelfTest(String clientProtocol, long elapsedMs, List<Seen> seenByServer) {}

    // HTTP/3 자기 호출용 클라이언트. 서버 이벤트 루프(2개)와 섞이지 않게 따로 1개
    private static final LoopResources H3_CLIENT_LOOP = LoopResources.create("h3-client", 1, true);

    private final ProtocolServers servers;
    private final Environment env;
    private final ObjectMapper objectMapper;
    private final MonitorHub hub;   // 요청 현황판 방송용 (실험 내용과는 상관없음)

    public ProtocolController(ProtocolServers servers, Environment env,
            ObjectMapper objectMapper, MonitorHub hub) {
        this.hub = hub;
        this.servers = servers;
        this.env = env;
        this.objectMapper = objectMapper;
    }

    /** 메뉴·화면이 쓰는 포트 정보 */
    @GetMapping("/info")
    public Info info() {
        int mainPort = env.getProperty("local.server.port", Integer.class, 0);
        return new Info(mainPort, servers.h2Port(), servers.h1Port(), servers.h3Port(),
                servers.monitorPort(), servers.monitorTlsPort(), servers.problem());
    }

    /** 지금 이 요청을 서버가 어떤 프로토콜·연결로 받았나 */
    @GetMapping("/whoami")
    public Seen whoami(ServerWebExchange exchange) {
        String t = threadName();
        return seen(exchange, t, t);
    }

    /** 논블로킹 1초 (Mono.delay). 연결 개수·멀티플렉싱 실험 */
    @GetMapping("/delay")
    public Mono<Seen> delay(ServerWebExchange exchange) {
        String received = threadName();
        return Mono.delay(Duration.ofSeconds(1))
                .doOnSubscribe(s -> hub.stage(exchange, "waiting"))
                .map(tick -> {
                    hub.stage(exchange, "resumed");
                    return seen(exchange, received, threadName());
                });
    }

    /**
     * 블로킹 1초 (Thread.sleep). HTTP/2에서 연결 하나 =
     * 이벤트 루프 하나라서 더 치명적인지 보는 실험
     */
    @GetMapping("/blocking")
    public Mono<Seen> blocking(ServerWebExchange exchange) {
        String received = threadName();
        return Mono.fromCallable(() -> {
            hub.stage(exchange, "blocking");
            Thread.sleep(1000);
            hub.stage(exchange, "blocking-done");
            return seen(exchange, received, threadName());
        });
    }

    /**
     * 서버 안의 HTTP/3 클라이언트로 이 서버의 /delay(또는 /blocking)를 count번 동시에 부른다.
     * 브라우저가 자체 서명 인증서로는 HTTP/3를 거의 쓰지 않아서, 서버 안에서 대신 확인한다.
     */
    @GetMapping("/h3-self-test")
    public Mono<SelfTest> h3SelfTest(
            @RequestParam(name = "count", defaultValue = "6") int count,
            @RequestParam(name = "run", required = false) String run,
            @RequestParam(name = "path", defaultValue = "delay") String path) {
        // 부를 수 있는 것은 논블로킹(delay)과 블로킹(blocking) 두 가지뿐
        String target = "blocking".equals(path) ? "blocking" : "delay";
        if (servers.h3Port() == 0) {
            return Mono.error(new IllegalStateException(
                    "HTTP/3 서버가 꺼져 있습니다: " + servers.problem()));
        }
        HttpClient client = HttpClient.create()
                .runOn(H3_CLIENT_LOOP)
                .protocol(HttpProtocol.HTTP3)
                // 자체 서명 인증서라 검증을 끈다 (실험용. 실제 서비스에서는 절대 금지)
                .secure(spec -> spec.sslContext(Http3SslContextSpec.forClient()
                        .configure(b -> b.trustManager(InsecureTrustManagerFactory.INSTANCE))))
                // 블로킹 실험에서 서버 이벤트 루프가 6초 멈추면 QUIC 응답(ACK)도 멈춘다. 유휴
                // 시간이 짧으면 클라이언트가 연결을 끊어 버림
                .http3Settings(s -> s.idleTimeout(Duration.ofSeconds(30))
                        .maxData(10_000_000)
                        .maxStreamDataBidirectionalLocal(1_000_000)
                        .maxStreamDataBidirectionalRemote(1_000_000)
                        .maxStreamsBidirectional(100));
        String base = "https://localhost:" + servers.h3Port() + "/api/proto/";
        String[] clientProtocol = {"?"};
        long start = System.nanoTime();
        // 1초짜리 요청 count개를 동시에 보낸다.
        // 참고: Reactor Netty 1.2의 HTTP/3 클라이언트는 요청마다
        // QUIC 연결을 새로 만든다(관찰 결과).
        return Flux.range(1, Math.max(1, Math.min(count, 20)))
                .flatMap(n -> {
                    String tag = run == null ? ""
                            : "?run=" + URLEncoder.encode(run, UTF_8) + "&n=" + n;
                    hub.sent(run, n, "HTTP/3.0", "/api/proto/" + target);
                    return client.get().uri(base + target + tag).responseSingle((res, body) -> {
                        clientProtocol[0] = res.version().text();
                        return body.asString();
                    });
                })
                .map(json -> read(json))
                .collectList()
                .map(list -> new SelfTest(clientProtocol[0],
                        (System.nanoTime() - start) / 1_000_000, list));
    }

    private static Seen seen(ServerWebExchange exchange, String received, String finished) {
        ServerHttpRequest request = exchange.getRequest();
        return new Seen(MonitorFilter.protocol(request), MonitorFilter.clientPort(request),
                received, finished);
    }

    private Seen read(String json) {
        try {
            return objectMapper.readValue(json, Seen.class);
        } catch (Exception e) {
            throw new IllegalStateException("응답을 읽지 못했습니다: " + json, e);
        }
    }

    private static String threadName() {
        return Thread.currentThread().getName();
    }
}
