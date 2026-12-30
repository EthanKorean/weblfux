package study.webflux.practice;

import java.time.Duration;
import java.util.Objects;

import org.springframework.core.env.Environment;
import org.springframework.http.client.reactive.ReactorClientHttpConnector;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;

import io.netty.channel.ChannelOption;
import reactor.core.publisher.Mono;
import reactor.netty.http.client.HttpClient;
import reactor.netty.resources.ConnectionProvider;
import reactor.netty.resources.LoopResources;
import study.webflux.monitor.MonitorHub;

/**
 * ④ 실전 실험이 쓰는 WebClient. 이 서버가 자기 자신을 호출한다.
 * 보내는 일이 실험 대상인 이벤트 루프(2개)를 쓰지 않게, 보내는 스레드는 따로 1개 둔다.
 */
@Component
public class PracticeClients {

    private static final Duration IDLE = Duration.ofSeconds(20);

    private final LoopResources loop = LoopResources.create("practice-client", 1, true);
    private final Environment env;
    private final MonitorHub hub;
    private final WebClient caller;

    public PracticeClients(Environment env, MonitorHub hub) {
        this.env = env;
        this.hub = hub;
        this.caller = webClient(ConnectionProvider.builder("practice")
                .maxConnections(1000)
                .maxIdleTime(IDLE)           // 부하 테스트가 끝나면 쓰지 않는 연결을 닫는다
                .evictInBackground(IDLE)
                .build());
    }

    /** 연결을 1000개까지 쓰는 기본 클라이언트 */
    WebClient caller() {
        return caller;
    }

    /** 연결 풀을 직접 정한 클라이언트. 요청마다 만들지 않고, 한 번 만들어 계속 쓴다 */
    WebClient webClient(ConnectionProvider pool) {
        HttpClient http = HttpClient.create(pool)
                .runOn(loop)
                .option(ChannelOption.CONNECT_TIMEOUT_MILLIS, 1000)      // 연결을 맺을 때까지
                .responseTimeout(Duration.ofSeconds(30));                // 응답이 올 때까지
        return WebClient.builder()
                .clientConnector(new ReactorClientHttpConnector(http))
                .build();
    }

    /** 현황판에 표시되게 이 서버를 호출한다. 연결을 얻어 실제로 보내는 순간을 알린다 */
    Mono<?> callOnBoard(WebClient client, String path, String run, int n) {
        return client.get()
                .uri(url(path) + "?run={run}&n={n}", Objects.requireNonNullElse(run, ""), n)
                .httpRequest(request -> hub.sent(run, n, "HTTP/1.1", path))
                .retrieve()
                .toBodilessEntity();
    }

    /** 이 서버의 주소. 포트는 서버가 켜진 뒤에 정해지므로 부를 때마다 읽는다 */
    String url(String path) {
        return "http://localhost:" + env.getProperty("local.server.port") + path;
    }
}
