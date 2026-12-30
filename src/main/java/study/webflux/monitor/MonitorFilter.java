package study.webflux.monitor;

import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.http.server.reactive.ServerHttpRequestDecorator;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;

import reactor.core.publisher.Mono;
import reactor.netty.http.server.HttpServerRequest;

/**
 * ?run=...&n=... 이 붙은 요청에 꼬리표를 달고, 받은 순간(received)과 응답을 끝낸 순간(done)을
 * 방송한다.
 * 중간 단계(blocking, waiting 등)는 컨트롤러가 MonitorHub.stage로 알린다.
 */
@Component
public class MonitorFilter implements WebFilter {

    private final MonitorHub hub;

    public MonitorFilter(MonitorHub hub) {
        this.hub = hub;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        ServerHttpRequest request = exchange.getRequest();
        String run = request.getQueryParams().getFirst("run");
        String n = request.getQueryParams().getFirst("n");
        if (run == null || run.isEmpty() || n == null) {
            return chain.filter(exchange);
        }
        MonitorHub.Tag tag = new MonitorHub.Tag(run, parse(n),
                protocol(request), clientPort(request),
                request.getPath().value());
        exchange.getAttributes().put(MonitorHub.TAG, tag);
        hub.emit(tag, "received");   // 이 코드는 요청을 받은 이벤트 루프 스레드에서 실행됨
        return chain.filter(exchange).doFinally(signal -> hub.emit(tag, "done"));
    }

    /** 서버가 본 HTTP 버전: HTTP/1.1, HTTP/2.0, HTTP/3.0 */
    public static String protocol(ServerHttpRequest request) {
        HttpServerRequest nativeReq = ServerHttpRequestDecorator.getNativeRequest(request);
        return nativeReq.version().text();
    }

    /**
     * 요청이 들어온 연결의 상대(클라이언트) 포트.
     * 연결마다 다르므로 "몇 번째 연결인지" 구분하는 데 씀
     */
    public static int clientPort(ServerHttpRequest request) {
        return request.getRemoteAddress() != null ? request.getRemoteAddress().getPort() : -1;
    }

    private static int parse(String n) {
        try {
            return Integer.parseInt(n);
        } catch (NumberFormatException e) {
            return 0;
        }
    }
}
