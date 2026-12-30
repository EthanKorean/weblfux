package study.webflux.lab;

import java.util.Objects;
import java.util.stream.Stream;

import org.springframework.core.env.Environment;
import org.springframework.http.client.reactive.ReactorClientHttpConnector;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.reactive.function.client.WebClient;

import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.netty.http.client.HttpClient;
import reactor.netty.resources.LoopResources;
import study.mvc.MvcServer;
import study.mvc.MvcServer.Threads;
import study.webflux.monitor.MonitorHub;

/** 실험 0. 1초 걸리는 요청 12개를 Spring MVC와 WebFlux에 똑같이 보낸다. */
@RestController
@RequestMapping("/api/compare")
public class CompareController {

    private static final int CALLS = 12;

    /** threads: 요청을 받은 스레드 수, blocked: 그중 1초 동안 멈춰서 기다린 스레드 수 */
    public record Compared(long elapsedMs, long threads, long blocked) {}

    private final WebClient webClient;
    private final MvcServer mvc;
    private final Environment env;
    private final MonitorHub hub;

    public CompareController(WebClient.Builder builder, MvcServer mvc,
            Environment env, MonitorHub hub) {
        // 브라우저는 서버 하나에 연결을 6개까지만 맺으므로 요청은 이 서버가 대신 보낸다.
        // 보내는 일이 비교 대상인 이벤트 루프(2개)를 쓰지 않게, 보내는 스레드는 따로 1개 둔다
        this.webClient = builder.clientConnector(new ReactorClientHttpConnector(
                HttpClient.create()
                .runOn(LoopResources.create("compare-client", 1, true)))).build();
        this.mvc = mvc;
        this.env = env;
        this.hub = hub;
    }

    @GetMapping("/{server}")
    public Mono<Compared> compare(@PathVariable("server") String server,
                                  @RequestParam(name = "run", required = false) String run) {
        return switch (server) {
            case "mvc-4" -> send(mvc.url(Threads.FOUR), run);
            case "mvc-12" -> send(mvc.url(Threads.TWELVE), run);
            case "mvc-virtual" -> send(mvc.url(Threads.VIRTUAL), run);
            case "webflux" -> send("http://localhost:"
                    + env.getProperty("local.server.port") + "/api/non-blocking", run);
            default -> Mono.error(AdvancedController.notFound(server));
        };
    }

    private Mono<Compared> send(String url, String run) {
        return Flux.range(1, CALLS)
                .flatMap(n -> webClient.get()
                        .uri(url + "?run={run}&n={n}", Objects.requireNonNullElse(run, ""), n)
                        .retrieve()
                        .bodyToMono(LabController.Result.class)
                        .doOnSubscribe(s -> hub.sent(run, n, "HTTP/1.1", url)))
                .collectList()
                .elapsed()
                .map(t -> new Compared(t.getT1(),
                        countThreads(t.getT2().stream()),
                        // 받은 스레드가 1초 뒤의 결과까지 만들었으면,
                        // 그 스레드가 멈춰서 기다린 것이다
                        countThreads(t.getT2().stream()
                                .filter(r -> r.receivedBy().equals(r.finishedBy())))));
    }

    private static long countThreads(Stream<LabController.Result> results) {
        return results.map(LabController.Result::receivedBy).distinct().count();
    }
}
