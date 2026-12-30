package study.webflux.lab;

import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.web.server.ResponseStatusException;

import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;

import reactor.test.StepVerifier;
import study.webflux.monitor.MonitorHub;

/**
 * 컨트롤러의 실험 결과를 StepVerifier로 확인하는 참고용 예제.
 * 화면의 설명과 컨트롤러가 어긋나지 않게 지켜 줍니다.
 * (withVirtualTime: 기다리지 않고 시간을 건너뜀)
 */
class ExerciseTest {

    // MonitorHub는 요청 현황판 방송용. 꼬리표(?run=) 없는 가짜 요청을 넘기면 방송하지 않음
    private final LabController controller = new LabController(new MonitorHub());
    private final MockServerWebExchange exchange = MockServerWebExchange.from(
            MockServerHttpRequest.get("/"));

    // 실험 5
    @Test
    void mono는_결과_하나() {
        StepVerifier.create(controller.mono())
                // 가벼운 작업이라 요청을 받은 스레드가 그대로 끝냄 (화면 실험 5의 설명)
                .expectNextMatches(r -> r.receivedBy().equals(r.finishedBy()))
                .verifyComplete();
    }

    // 실험 3
    @Test
    void flux는_5개_뒤_done_이벤트() {
        StepVerifier.Step<ServerSentEvent<String>> step =
                StepVerifier.withVirtualTime(controller::flux).expectSubscription();
        // 0.5초마다 하나씩: 0.5초가 되기 전엔 없고, 되는 순간 하나 나옴 (5번 반복)
        for (int i = 0; i < 5; i++) {
            step = step.expectNoEvent(Duration.ofMillis(499))
                    .thenAwait(Duration.ofMillis(1))
                    .expectNextCount(1);
        }
        step.expectNextMatches(e -> "done".equals(e.event())).verifyComplete();
    }

    // 실험 2
    @Test
    void 구독_전엔_0_두_번_구독하면_2() {
        StepVerifier.create(controller.lazy())
                .expectNext("조립만 하고 구독 전 실행 횟수: 0\n두 번 구독 후 실행 횟수: 2")
                .verifyComplete();
    }

    // 실험 1-B: 예약만 하고 스레드를 놓아줌. 1초 전엔 결과가 없고 1초가 되면 나옴
    @Test
    void 논블로킹은_1초_예약_뒤에_결과() {
        StepVerifier.withVirtualTime(() -> controller.nonBlocking(exchange))
                .expectSubscription()
                .expectNoEvent(Duration.ofMillis(900))
                .thenAwait(Duration.ofMillis(100))
                .expectNextCount(1)
                .verifyComplete();
    }

    // 실험 4
    @Test
    void 짝수만_골라_10배() {
        StepVerifier.create(controller.operator("map"))
                .expectNext("[20, 40, 60]")
                .verifyComplete();
    }

    @Test
    void flatMap과_zip() {
        StepVerifier.create(controller.operator("flatmap")).expectNext("user-7").verifyComplete();
        StepVerifier.create(controller.operator("zip")).expectNext("kim:100").verifyComplete();
    }

    @Test
    void 에러는_기본값으로_대체() {
        StepVerifier.create(controller.operator("error")).expectNext("기본값").verifyComplete();
    }

    @Test
    void 없는_연산자는_404() {
        StepVerifier.create(controller.operator("없음"))
                .expectErrorMatches(e -> e instanceof ResponseStatusException r
                        && r.getStatusCode() == HttpStatus.NOT_FOUND)
                .verify();
    }
}
