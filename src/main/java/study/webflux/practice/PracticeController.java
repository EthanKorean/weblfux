package study.webflux.practice;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.time.Duration;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Stream;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import study.webflux.lab.AdvancedController;
import study.webflux.order.NewOrder;
import study.webflux.order.OrderRepository;
import study.webflux.order.OrderService;
import study.webflux.order.OutOfStockException;

/** ④ 실전 실험 1, 5, 6, 9: 트랜잭션, 오류 로그, 멈춘 이벤트 루프, 요청 번호 */
@RestController
@RequestMapping("/api/practice")
public class PracticeController {

    private static final Logger log = LoggerFactory.getLogger(PracticeController.class);

    /** left: 실패한 주문이 DB에 남은 개수 */
    public record Placed(String error, long left) {}

    /** where: 이 스레드가 실행 중인 이 프로젝트의 코드. 없으면 빈 글자 */
    public record LoopState(String thread, String state, String where) {

        /** 우리 코드를 실행하다가 멈춰 있는가. RUNNABLE은 일하거나 새 요청을 기다리는 상태다 */
        boolean stopped() {
            return !state.equals("RUNNABLE") && !where.isEmpty();
        }
    }

    /** loops: 이벤트 루프가 멈춘 동안 확인한 상태 */
    public record Blocked(long elapsedMs, List<LoopState> loops) {}

    public record LogLine(String step, String thread, String plain, String propagated) {}

    private final OrderService orderService;
    private final OrderRepository orders;
    private final PracticeClients clients;

    // 실험 1을 동시에 실행해도 자기 주문만 셀 수 있게, 실행할 때마다 주문 수량을 다르게 한다
    private final AtomicInteger runs = new AtomicInteger();

    public PracticeController(OrderService orderService, OrderRepository orders,
            PracticeClients clients) {
        this.orderService = orderService;
        this.orders = orders;
        this.clients = clients;
    }

    // 실험 1. 재고가 없는 상품을 주문한다. 트랜잭션이 없으면 저장한 주문이 그대로 남는다
    @PostMapping("/transaction/{mode}")
    public Mono<Placed> transaction(@PathVariable("mode") String mode) {
        NewOrder soldOut = new NewOrder("한정판 마우스", runs.incrementAndGet());
        Mono<?> place = switch (mode) {
            case "on" -> orderService.place(soldOut);
            case "off" -> orderService.placeWithoutTransaction(soldOut);
            default -> Mono.error(AdvancedController.notFound(mode));
        };
        Mono<String> error = place.map(order -> "")
                .onErrorResume(OutOfStockException.class, e -> Mono.just(e.getMessage()));
        return error.flatMap(message -> orders
                .countByProductAndQuantity(soldOut.product(), soldOut.quantity())
                .map(left -> new Placed(message, left)));
    }

    // 실험 5. 0.1초 안에 응답이 없어 실패하는 배송 조회.
    // checkpoint가 있을 때와 없을 때의 오류 로그를 비교한다
    @GetMapping("/trace/{mode}")
    public Mono<List<String>> trace(@PathVariable("mode") String mode) {
        Mono<String> delivery = Mono.<String>never().timeout(Duration.ofMillis(100));
        Mono<String> call = switch (mode) {
            case "plain" -> delivery;
            case "checkpoint" -> delivery.checkpoint("주문 3번의 배송 조회");
            default -> Mono.error(AdvancedController.notFound(mode));
        };
        return call.map(List::of)
                .onErrorResume(TimeoutException.class, e -> Mono.just(printed(e)));
    }

    private static List<String> printed(Throwable e) {
        StringWriter out = new StringWriter();
        e.printStackTrace(new PrintWriter(out));
        return out.toString().lines()
                .map(line -> line.replace("\t", "    "))
                .toList();
    }

    // 실험 6. 이벤트 루프를 1초 멈추는 요청을 보내고, 0.05초마다 확인해
    // 멈춘 이벤트 루프가 어느 코드에 있는지 본다
    @GetMapping("/blocked-thread")
    public Mono<Blocked> blockedThread(
            @RequestParam(name = "run", required = false) String run) {
        Mono<List<LoopState>> look = Flux.interval(Duration.ofMillis(50))
                .map(tick -> eventLoops())
                .filter(loops -> loops.stream().anyMatch(LoopState::stopped))
                .next()
                .timeout(Duration.ofSeconds(3));
        Mono<?> block = clients.callOnBoard(clients.caller(), "/api/blocking", run, 1);
        return Mono.zip(look, block, (loops, response) -> loops)
                .elapsed()
                .map(t -> new Blocked(t.getT1(), t.getT2()));
    }

    private static List<LoopState> eventLoops() {
        return Thread.getAllStackTraces().entrySet().stream()
                // 실제 서버는 reactor-http-*, Spring Boot 테스트는 webflux-http-*
                .filter(e -> e.getKey().getName().matches("(reactor|webflux)-http-.*"))
                .sorted(Map.Entry.comparingByKey(Comparator.comparing(Thread::getName)))
                .map(e -> new LoopState(e.getKey().getName(), e.getKey().getState().name(),
                        ownCode(e.getValue())))
                .toList();
    }

    /** 스레드가 지금 실행 중인 코드 중에서 이 프로젝트의 코드. 없으면 빈 글자 */
    private static String ownCode(StackTraceElement[] stack) {
        return Stream.of(stack)
                .filter(frame -> frame.getClassName().startsWith("study."))
                .findFirst()
                .map(frame -> "%s.%s ← %s %d번째 줄".formatted(
                        stack[0].getClassName().replaceAll(".*\\.", ""), stack[0].getMethodName(),
                        frame.getFileName(), frame.getLineNumber()))
                .orElse("");
    }

    // 실험 9. 스레드가 바뀌기 전과 후에 로그를 남긴다
    @GetMapping("/log")
    public Mono<List<LogLine>> logging() {
        MDC.put("plain", MDC.get(RequestId.KEY));   // 비교용: MDC에만 넣은 값
        LogLine first = write("주문 조회 시작");
        MDC.remove("plain");     // 이 스레드가 다른 요청을 처리하기 전에 지운다
        return Mono.delay(Duration.ofMillis(100))
                .map(tick -> List.of(first, write("배송 조회 끝")));
    }

    private static LogLine write(String step) {
        log.info(step);
        return new LogLine(step, Thread.currentThread().getName(),
                MDC.get("plain"), MDC.get(RequestId.KEY));
    }
}
