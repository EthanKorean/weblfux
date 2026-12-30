package study.webflux.monitor;

import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;

import reactor.core.publisher.Flux;
import reactor.core.publisher.Sinks;

/**
 * 요청 현황판(화면)에 "어느 요청이 지금 어느 단계에 있는지"를 실시간으로 방송한다.
 *
 * 요청 주소에 ?run=실행ID&n=요청번호 가 붙어 있을 때만 기록한다(MonitorFilter가 꼬리표를 붙임).
 * 방송은 실험용 이벤트 루프가 아니라 전용 스레드 1개를 쓰는 별도 포트(ProtocolServers)로 나간다.
 * 실험이 이벤트 루프를 멈춰도 현황판은 멈추지 않게 하기 위해서다.
 */
@Component
public class MonitorHub {

    /** 꼬리표를 exchange에 저장할 때 쓰는 이름 */
    static final String TAG = MonitorHub.class.getName() + ".tag";

    /** 요청 꼬리표: 어느 실행(run)의 몇 번째(n) 요청인지 + 연결 정보 */
    public record Tag(String run, int n, String protocol, int clientPort, String path) {}

    /**
     * 화면으로 보내는 사건 하나.
     * stage: sent(보냄) · received(이벤트 루프가 수신) ·
     * blocking(이 스레드가 1초 붙잡힘) · blocking-done ·
     *        waiting(타이머 예약, 스레드 풀어 줌) · resumed(타이머가 깨움) · done(응답 보냄)
     * blocking을 보낸 스레드가 이벤트 루프가 아니면(boundedElastic
     * 등) 화면은 boundedElastic 칸에 그린다.
     */
    public record Event(long t, String run, int n, String stage, String thread,
                        String protocol, int clientPort, String path) {}

    private final Sinks.Many<Event> sink = Sinks.many().multicast().directBestEffort();

    public Flux<Event> events() {
        return sink.asFlux();
    }

    /** 요청 처리 중 지금 단계를 알림. 꼬리표 없는 요청(일반 클릭 등)은 무시 */
    public void stage(ServerWebExchange exchange, String stage) {
        Tag tag = exchange.getAttribute(TAG);
        if (tag != null) {
            emit(tag, stage);
        }
    }

    /**
     * 서버가 클라이언트가 되어 요청을 보냄.
     * 연결은 받은 쪽이 알려 주므로 포트는 0. run이 없으면 무시
     */
    public void sent(String run, int n, String protocol, String path) {
        if (run != null) {
            emit(new Tag(run, n, protocol, 0, path), "sent");
        }
    }

    /**
     * 여러 스레드가 동시에 방송하면 Sink가 거절하므로(동시 호출 금지 규칙) 한 번에 한 스레드만
     * 보내게 잠근다.
     * 현황판은 보조 기능이라 방송에 실패해도 실제 요청은 절대 실패시키지 않는다(결과를 무시).
     */
    public void emit(Tag tag, String stage) {
        Event event = new Event(System.currentTimeMillis(), tag.run(), tag.n(), stage,
                Thread.currentThread().getName(), tag.protocol(), tag.clientPort(), tag.path());
        synchronized (sink) {
            sink.tryEmitNext(event);
        }
    }
}
