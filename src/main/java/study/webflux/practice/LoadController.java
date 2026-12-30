package study.webflux.practice;

import java.time.Duration;
import java.util.Queue;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.atomic.LongAdder;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import study.webflux.lab.AdvancedController;

/** ④ 실전 실험 7: 부하 테스트. 사용자 수만큼 동시에, 3초 동안 요청을 반복해서 보낸다 */
@RestController
@RequestMapping("/api/practice")
public class LoadController {

    private static final Duration LENGTH = Duration.ofSeconds(3);

    /** 응답 시간은 ms. p50은 요청의 절반이, p99는 100개 중 99개가 이 시간 안에 끝난다는 뜻이다 */
    public record Load(int users, long perSecond, long p50, long p99, long failed) {}

    private final PracticeClients clients;

    public LoadController(PracticeClients clients) {
        this.clients = clients;
    }

    // 부하를 받는 API. 둘 다 0.1초를 기다리는데, blocking은 그 전에 이벤트 루프를 0.01초 멈춘다
    @GetMapping("/work/{kind}")
    public Mono<String> work(@PathVariable("kind") String kind) {
        Mono<String> wait = Mono.delay(Duration.ofMillis(100)).thenReturn("완료");
        return switch (kind) {
            case "good" -> wait;
            case "blocking" -> Mono.fromCallable(() -> {
                Thread.sleep(10);
                return "";
            }).then(wait);
            default -> Mono.error(AdvancedController.notFound(kind));
        };
    }

    @GetMapping("/load/{kind}")
    public Mono<Load> load(@PathVariable("kind") String kind, @RequestParam("users") int users) {
        if (users < 1 || users > 500) {
            return Mono.error(new ResponseStatusException(HttpStatus.BAD_REQUEST));
        }
        // 없는 이름이면 부하를 보내기 전에 오류로 끝난다
        return work(kind).then(Mono.defer(() -> run(kind, users)));
    }

    private Mono<Load> run(String kind, int users) {
        String url = clients.url("/api/practice/work/" + kind);
        Queue<Long> times = new ConcurrentLinkedQueue<>();
        LongAdder failed = new LongAdder();
        long start = System.nanoTime();
        Mono<Void> once = Mono.defer(() -> {
            long sent = System.nanoTime();
            return clients.caller().get().uri(url).retrieve().toBodilessEntity()
                    .doOnSuccess(response -> times.add(millisSince(sent)))
                    .doOnError(e -> failed.increment())
                    .onErrorComplete()
                    .then();
        });
        return Flux.range(1, users)
                .flatMap(user -> once.repeat(() -> millisSince(start) < LENGTH.toMillis()), users)
                .then(Mono.fromCallable(() -> {
                    long[] sorted = times.stream().mapToLong(Long::longValue).sorted().toArray();
                    return new Load(users, sorted.length * 1000L / millisSince(start),
                            percentile(sorted, 50), percentile(sorted, 99), failed.sum());
                }));
    }

    private static long millisSince(long startNanos) {
        return (System.nanoTime() - startNanos) / 1_000_000;
    }

    private static long percentile(long[] sorted, int percent) {
        return sorted.length == 0 ? 0 : sorted[sorted.length * percent / 100];
    }
}
