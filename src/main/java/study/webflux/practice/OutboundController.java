package study.webflux.practice;

import java.time.Duration;
import java.util.List;
import java.util.Map;

import org.springframework.http.HttpStatusCode;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.server.ResponseStatusException;

import reactor.core.Exceptions;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.netty.http.client.HttpClientRequest;
import reactor.netty.resources.ConnectionProvider;
import study.webflux.lab.AdvancedController;

/** ④ 실전 실험 2, 3: WebClient의 연결 풀과 오류 처리 */
@RestController
@RequestMapping("/api/practice")
public class OutboundController {

    private static final int CALLS = 12;

    /** error: 실패한 요청의 예외 이름. 모두 성공하면 null */
    public record Pooled(long elapsedMs, int succeeded, int failed, String error) {}

    /** exception: 발생한 예외, handled: 사용자에게 보여 줄 결과 */
    public record Outcome(String exception, String handled, long elapsedMs) {}

    private record Handled(String exception, String text) {}

    private final PracticeClients clients;
    private final Map<String, WebClient> pools;     // 실험 2. 연결 풀마다 클라이언트 하나

    public OutboundController(PracticeClients clients) {
        this.clients = clients;
        this.pools = Map.of(
                "4", client(4, Duration.ofSeconds(45)),
                "12", client(12, Duration.ofSeconds(45)),
                "4-timeout", client(4, Duration.ofMillis(1500)));
    }

    private WebClient client(int connections, Duration acquireTimeout) {
        return clients.webClient(ConnectionProvider.builder("pool-" + connections)
                .maxConnections(connections)
                .pendingAcquireTimeout(acquireTimeout)
                .pendingAcquireMaxCount(-1)     // 화면을 여러 개 열고 실행해도 바로 실패하지 않게
                .build());
    }

    // 실험 2. 1초 걸리는 API를 12번 동시에 호출한다. 연결 풀에 따라 동시에 나가는 개수가 다르다
    @GetMapping("/pool/{name}")
    public Mono<Pooled> pool(@PathVariable("name") String name,
            @RequestParam(name = "run", required = false) String run) {
        WebClient client = pools.get(name);
        if (client == null) {
            return Mono.error(AdvancedController.notFound(name));
        }
        return Flux.range(1, CALLS)
                .flatMap(n -> failureOf(clients.callOnBoard(client, "/api/non-blocking", run, n)))
                .collectList()
                .elapsed()
                .map(t -> {
                    List<String> failures = t.getT2();
                    return new Pooled(t.getT1(), CALLS - failures.size(), failures.size(),
                            failures.isEmpty() ? null : failures.getFirst());
                });
    }

    /** 성공하면 비어 있고, 실패하면 예외 이름을 준다 */
    private static Mono<String> failureOf(Mono<?> call) {
        return call.then(Mono.<String>empty())
                .onErrorResume(e -> Mono.just(rootName(e)));
    }

    // 실험 3. 외부 API가 실패하는 네 가지 경우. 어떤 예외가 나오고 어떻게 처리하는지 본다
    @GetMapping("/outbound/{kind}")
    public Mono<Outcome> outbound(@PathVariable("kind") String kind) {
        String target = switch (kind) {
            case "slow" -> clients.url("/api/non-blocking");   // 1초 걸린다. 제한 시간은 0.5초
            case "404", "500" -> clients.url("/api/practice/delivery/" + kind);
            case "refused" -> "http://localhost:1/";           // 아무도 듣지 않는 포트
            default -> throw AdvancedController.notFound(kind);
        };
        return clients.caller().get()
                .uri(target)
                .httpRequest(request -> request.<HttpClientRequest>getNativeRequest()
                        .responseTimeout(Duration.ofMillis(500)))
                .retrieve()
                .onStatus(status -> status.value() == 404,
                        response -> Mono.error(new DeliveryNotFoundException()))
                .onStatus(HttpStatusCode::is5xxServerError,
                        response -> Mono.error(new DeliveryFailedException()))
                .bodyToMono(String.class)
                .map(body -> new Handled(null, body))
                .onErrorResume(DeliveryNotFoundException.class,
                        e -> Mono.just(new Handled(names(e), "배송 정보 없음")))
                .onErrorResume(e -> Mono.just(new Handled(names(e), "배송 조회 실패")))
                .elapsed()
                .map(t -> new Outcome(t.getT2().exception(), t.getT2().text(), t.getT1()));
    }

    /** 실험 3이 부르는 배송 API 흉내. 정해진 상태 코드로 응답한다 */
    @GetMapping("/delivery/{status}")
    public Mono<Void> delivery(@PathVariable("status") int status) {
        return Mono.error(new ResponseStatusException(HttpStatusCode.valueOf(status)));
    }

    static class DeliveryNotFoundException extends RuntimeException {}

    static class DeliveryFailedException extends RuntimeException {}

    private static String rootName(Throwable e) {
        Throwable root = Exceptions.unwrap(e);
        while (root.getCause() != null) {
            root = root.getCause();
        }
        return root.getClass().getSimpleName();
    }

    /** 받은 예외와, 그 안에 든 진짜 원인 */
    private static String names(Throwable e) {
        String root = rootName(e);
        String name = e.getClass().getSimpleName();
        return name.equals(root) ? name : name + " (원인: " + root + ")";
    }
}
