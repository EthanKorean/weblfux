package study.webflux.lab;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.IntFunction;

import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.server.ResponseStatusException;

import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.util.retry.Retry;
import study.webflux.monitor.MonitorHub;

/** WebFlux 심화(8~11단계) 실험 API. webflux.js가 부른다. */
@RestController
@RequestMapping("/api/advanced")
public class AdvancedController {

    private static final int CALLS = 6;

    public record FanOut(long elapsedMs, List<Integer> order) {}

    /** made: 그동안 나온 데이터 수, handled: 처리한 데이터 번호, error: 오류로 끝났으면 그 내용 */
    public record Pressure(int made, List<Long> handled, String error, long elapsedMs) {}

    public record Attempt(int n, long startedMs, String outcome) {}

    public record Retried(List<Attempt> attempts, String result, long elapsedMs) {}

    public record Carried(
            String setThread, String readThread, String threadLocal, String context) {}

    private static final ThreadLocal<String> USER = new ThreadLocal<>();

    private final WebClient webClient;
    private final Environment env;
    private final MonitorHub hub;

    public AdvancedController(WebClient.Builder builder, Environment env, MonitorHub hub) {
        this.webClient = builder.build();
        this.env = env;
        this.hub = hub;
    }

    // 실험 7. 이 서버가 1초 걸리는 API(/api/non-blocking)를 6번 호출한다. 연산자에 따라 동시에
    // 나가는 개수가 다르다
    @GetMapping("/fan-out/{operator}")
    public Mono<FanOut> fanOut(@PathVariable("operator") String operator,
                               @RequestParam(name = "run", required = false) String run) {
        Flux<Integer> ids = Flux.range(1, CALLS);
        Flux<Integer> results = switch (operator) {
            case "concatMap" -> ids.concatMap(n -> call(n, run));
            case "flatMap" -> ids.flatMap(n -> call(n, run));
            case "flatMap2" -> ids.flatMap(n -> call(n, run), 2);
            case "flatMapSequential2" -> ids.flatMapSequential(n -> call(n, run), 2);
            default -> throw notFound(operator);
        };
        return results.collectList().elapsed().map(t -> new FanOut(t.getT1(), t.getT2()));
    }

    private Mono<Integer> call(int n, String run) {
        String path = "/api/non-blocking";
        return webClient.get()
                .uri("http://localhost:" + env.getProperty("local.server.port") + path
                        + "?run={run}&n={n}", run, n)
                .retrieve()
                .bodyToMono(LabController.Result.class)
                .doOnSubscribe(s -> hub.sent(run, n, "HTTP/1.1", path))
                .thenReturn(n);
    }

    // 실험 8. 0.01초마다 나오는 데이터를 0.1초에 하나씩 처리한다. 5개를 처리하면 끝낸다
    @GetMapping("/backpressure/{mode}")
    public Mono<Pressure> backpressure(@PathVariable("mode") String mode) {
        AtomicInteger made = new AtomicInteger();
        Flux<Long> ticks = Flux.interval(Duration.ofMillis(10))
                .doOnNext(n -> made.incrementAndGet());
        Flux<Long> source = switch (mode) {
            case "none" -> ticks;
            case "drop" -> ticks.onBackpressureDrop();
            case "latest" -> ticks.onBackpressureLatest();
            case "buffer" -> ticks.onBackpressureBuffer(20);
            default -> throw notFound(mode);
        };
        List<Long> handled = Collections.synchronizedList(new ArrayList<>());
        return source
                .concatMap(n -> Mono.delay(Duration.ofMillis(100)).thenReturn(n), 1)
                .take(5)
                .doOnNext(handled::add)
                .then(Mono.just(""))
                .onErrorResume(e -> Mono.just(String.valueOf(e.getMessage())))
                .elapsed()
                .map(t -> new Pressure(made.get(), List.copyOf(handled),
                        t.getT2().isEmpty() ? null : t.getT2(), t.getT1()));
    }

    // 실험 9. 시간 제한 0.5초, 최대 3번 재시도, 그래도 안 되면 "조회 실패"
    @GetMapping("/retry/{api}")
    public Mono<Retried> retry(@PathVariable("api") String api) {
        IntFunction<Mono<String>> externalApi = externalApi(api);
        List<Attempt> attempts = Collections.synchronizedList(new ArrayList<>());
        long start = System.nanoTime();
        AtomicInteger count = new AtomicInteger();
        Mono<String> attempt = Mono.defer(() -> {
            int n = count.incrementAndGet();
            long startedMs = millisSince(start);
            return externalApi.apply(n)
                    .timeout(Duration.ofMillis(500))
                    .doOnSuccess(v -> attempts.add(new Attempt(n, startedMs, "성공")))
                    .doOnError(e -> attempts.add(new Attempt(n, startedMs,
                            e instanceof TimeoutException
                                ? "0.5초 안에 응답 없음" : e.getMessage())));
        });
        return attempt
                .retryWhen(Retry.backoff(3, Duration.ofMillis(100)))
                .onErrorResume(e -> Mono.just("조회 실패"))
                .map(result -> new Retried(List.copyOf(attempts), result, millisSince(start)));
    }

    /**
     * 외부 API 흉내. 몇 번째 시도인지 받는다. flaky:
     * 두 번 실패하고 세 번째에 성공, hang: 응답하지 않음
     */
    private static IntFunction<Mono<String>> externalApi(String api) {
        return switch (api) {
            case "flaky" -> n -> n < 3
                    ? Mono.error(new IllegalStateException("서버 오류")) : Mono.just("배송 중");
            case "hang" -> n -> Mono.never();
            default -> throw notFound(api);
        };
    }

    // 실험 10. 같은 값을 ThreadLocal과 Context에 넣고, 스레드가 바뀐 뒤에 읽는다
    @GetMapping("/context")
    public Mono<Carried> context() {
        String setThread = Thread.currentThread().getName();
        USER.set("kim");
        return Mono.delay(Duration.ofMillis(10))   // 여기서 parallel 스레드로 바뀐다
                .flatMap(tick -> Mono.deferContextual(ctx -> Mono.just(new Carried(
                        setThread, Thread.currentThread().getName(), USER.get(), ctx.get("user")))))
                .contextWrite(ctx -> ctx.put("user", "kim"));
    }

    private static long millisSince(long startNanos) {
        return (System.nanoTime() - startNanos) / 1_000_000;
    }

    public static ResponseStatusException notFound(String name) {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "없는 실험: " + name);
    }
}
