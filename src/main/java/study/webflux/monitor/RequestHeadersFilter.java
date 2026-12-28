package study.webflux.monitor;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.TreeMap;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;

import reactor.core.publisher.Mono;

/**
 * 서버가 받은 요청 헤더를 응답 헤더 하나에 담아 돌려준다. 네트워크 바의 툴팁이 쓴다.
 * 브라우저가 붙이는 헤더(User-Agent, Accept-Encoding 등)는 화면의 JavaScript가 읽을 수 없기 때문이다.
 */
@Component
public class RequestHeadersFilter implements WebFilter {

    public static final String HEADER = "X-Study-Request-Headers";

    // 로그인 정보가 들어 있을 수 있는 헤더. 이름만 알려 주고 값은 돌려주지 않는다
    private static final Set<String> SECRET = Set.of("cookie", "authorization", "proxy-authorization");

    private final ObjectMapper objectMapper;

    public RequestHeadersFilter(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        if (exchange.getRequest().getPath().value().startsWith("/api/")) {
            exchange.getResponse().getHeaders().set(HEADER, encode(exchange.getRequest().getHeaders()));
        }
        return chain.filter(exchange);
    }

    /** JSON으로 만든 뒤, 헤더에 넣을 수 있는 문자로 바꾼다. 화면은 decodeURIComponent로 되돌린다 */
    private String encode(HttpHeaders headers) {
        TreeMap<String, String> seen = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        headers.forEach((name, values) ->
                seen.put(name, SECRET.contains(name.toLowerCase()) ? "(값 숨김)" : String.join(", ", values)));
        try {
            return URLEncoder.encode(objectMapper.writeValueAsString(seen), StandardCharsets.UTF_8).replace("+", "%20");
        } catch (JsonProcessingException e) {
            return "";   // 보조 기능이므로 실패해도 요청은 그대로 처리한다
        }
    }
}
