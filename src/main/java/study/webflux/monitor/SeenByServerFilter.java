package study.webflux.monitor;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Pattern;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import org.springframework.web.util.UriUtils;

import reactor.core.publisher.Mono;

/**
 * 서버가 본 연결 번호(클라이언트 포트)와 요청 헤더를 응답 헤더 하나에 담아 돌려준다. 네트워크 바가
 * 쓴다.
 * 어느 연결로 보냈는지, 브라우저가 어떤 헤더를 붙였는지는 화면의 JavaScript가 알 수 없기 때문이다.
 */
@Component
public class SeenByServerFilter implements WebFilter {

    public static final String HEADER = "X-Study-Seen-By-Server";

    // 로그인 정보나 비밀 키가 들어 있을 수 있는 헤더 (Cookie, Authorization, X-Api-Key 등). 이름만
    // 알려 주고 값은 돌려주지 않는다
    private static final Pattern SECRET = Pattern.compile(
            "cookie|auth|token|key|secret", Pattern.CASE_INSENSITIVE);

    private final ObjectMapper objectMapper;

    public SeenByServerFilter(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        if (exchange.getRequest().getPath().value().startsWith("/api/")) {
            exchange.getResponse().getHeaders().set(HEADER, encode(exchange.getRequest()));
        }
        return chain.filter(exchange);
    }

    /** JSON으로 만든 뒤, 헤더에 넣을 수 있는 문자로 바꾼다. 화면은 decodeURIComponent로 되돌린다 */
    private String encode(ServerHttpRequest request) {
        TreeMap<String, String> headers = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        request.getHeaders().forEach((name, values) ->
                headers.put(name, SECRET.matcher(name).find()
                ? "(값 숨김)" : String.join(", ", values)));
        try {
            String json = objectMapper.writeValueAsString(
                    Map.of("clientPort", MonitorFilter.clientPort(request), "headers", headers));
            return UriUtils.encode(json, StandardCharsets.UTF_8);
        } catch (JsonProcessingException e) {
            return "";   // 보조 기능이므로 실패해도 요청은 그대로 처리한다
        }
    }
}
