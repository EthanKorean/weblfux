package study.webflux;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicInteger;

import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.server.ServerWebExchange;

import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

@RestController
@RequestMapping("/api")
public class LabController {

    // 공장 현황판에 "지금 이 단계"를 알리는 용도. 실험 내용과는 상관없음 (hub.stage(...) 줄은 무시하고 읽어도 됨)
    private final MonitorHub hub;

    public LabController(MonitorHub hub) {
        this.hub = hub;
    }

    /**
     * receivedBy: 요청을 받은 스레드(핸들러 호출 시점), finishedBy: 결과를 만든 스레드(실행 시점).
     * 화면 실험 4의 이론값(블로킹 3초·논블로킹 1초)은 이벤트 루프 2개 · 요청 6개 · 1초 작업({@link #slowCall}) 기준이므로,
     * 이 값들을 바꾸면 index.html의 숫자도 함께 고친다.
     */
    public record Result(String receivedBy, String finishedBy) {}

    // 실험 1. Mono: 결과가 0개 또는 1개
    @GetMapping("/mono")
    public Mono<Result> mono() {
        String received = threadName();
        return Mono.fromSupplier(() -> new Result(received, threadName()));
    }

    // 실험 2. Flux: 결과가 0개 이상. 0.5초마다 하나씩 흘려보냄
    @GetMapping(value = "/flux", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public Flux<ServerSentEvent<String>> flux() {
        return Flux.interval(Duration.ofMillis(500))
                .take(5)
                .map(i -> ServerSentEvent.builder((i + 1) + "번째 데이터 · " + threadName()).build())
                // 정상 종료를 화면이 알 수 있도록 마지막에 done 이벤트를 보냄
                .concatWith(Flux.just(ServerSentEvent.<String>builder("끝").event("done").build()));
    }

    // 실험 3. 구독해야 실행된다
    @GetMapping("/lazy")
    public Mono<String> lazy() {
        AtomicInteger count = new AtomicInteger();
        Mono<Integer> mono = Mono.fromSupplier(count::incrementAndGet);
        Mono<Integer> twice = mono.then(mono);   // 조립만 함. 아직 아무것도 실행되지 않음
        String before = "조립만 하고 구독 전 실행 횟수: " + count.get();

        // then(mono): mono를 한 번 구독해 끝내고, 이어서 한 번 더 구독함 (총 2번 실행).
        // 합쳐진 Mono 전체는 WebFlux가 한 번 구독해 줌
        return twice
                .map(n -> before + "\n두 번 구독 후 실행 횟수: " + count.get());
    }

    // 실험 4-A. 나쁜 예: 이벤트 루프 스레드를 1초 동안 붙잡음
    @GetMapping("/blocking")
    public Mono<Result> blocking(ServerWebExchange exchange) {
        String received = threadName();
        return slowCall(received, exchange);
    }

    // 실험 4-B. 좋은 예: 1초 뒤에 알려 달라고 예약만 하고 스레드는 놓아줌
    @GetMapping("/non-blocking")
    public Mono<Result> nonBlocking(ServerWebExchange exchange) {
        String received = threadName();
        return Mono.delay(Duration.ofSeconds(1))
                .doOnSubscribe(s -> hub.stage(exchange, "waiting"))   // 타이머만 걸고 스레드는 돌려보냄
                .map(tick -> {
                    hub.stage(exchange, "resumed");                    // 타이머 스레드(parallel-N)가 깨워서 이어감
                    return new Result(received, threadName());
                });
    }

    // 실험 5. 블로킹 코드를 피할 수 없을 때: 전용 스레드 풀로 넘김
    @GetMapping("/offload")
    public Mono<Result> offload(ServerWebExchange exchange) {
        String received = threadName();
        // 4-A와 같은 코드. 다른 점은 subscribeOn 한 줄뿐
        return slowCall(received, exchange).subscribeOn(Schedulers.boundedElastic());
    }

    // 실험 6. 연산자
    @GetMapping("/op/{name}")
    public Mono<String> operator(@PathVariable("name") String name) {
        return switch (name) {
            case "map" -> Flux.range(1, 6)
                    .filter(n -> n % 2 == 0)
                    .map(n -> n * 10)
                    .collectList()
                    .map(Object::toString);
            case "flatmap" -> Mono.just(7)
                    .flatMap(id -> findName(id));
            case "zip" -> Mono.zip(Mono.just("kim"), Mono.just(100))
                    .map(t -> t.getT1() + ":" + t.getT2());
            case "error" -> Mono.<String>error(new IllegalStateException("조회 실패"))
                    .onErrorResume(e -> Mono.just("기본값"));
            default -> Mono.error(new ResponseStatusException(HttpStatus.NOT_FOUND, "없는 실험: " + name));
        };
    }

    /** 1초 동안 스레드를 붙잡는 블로킹 코드 (실험 4-A, 5 공용) */
    private Mono<Result> slowCall(String received, ServerWebExchange exchange) {
        return Mono.fromCallable(() -> {
            hub.stage(exchange, "blocking");        // 지금 스레드가 1초 동안 붙잡힘
            Thread.sleep(1000);
            hub.stage(exchange, "blocking-done");
            return new Result(received, threadName());
        });
    }

    private Mono<String> findName(int id) {
        return Mono.just("user-" + id);
    }

    private static String threadName() {
        return Thread.currentThread().getName();
    }
}
