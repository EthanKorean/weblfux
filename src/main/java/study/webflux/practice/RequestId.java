package study.webflux.practice;

import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.Pattern;

import org.slf4j.MDC;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.server.reactive.HttpHandlerDecoratorFactory;

import io.micrometer.context.ContextRegistry;

/**
 * 요청마다 번호를 붙여 로그에 함께 남긴다.
 * 번호는 Context에 넣는다. 스레드가 바뀔 때마다 MDC로 옮겨진다
 * (application.properties의 spring.reactor.context-propagation=auto).
 */
@Configuration
public class RequestId {

    static final String KEY = "requestId";
    static final String HEADER = "X-Request-Id";

    // 받은 값을 로그에 그대로 쓰므로, 줄바꿈 같은 글자가 섞인 번호는 쓰지 않는다
    private static final Pattern SAFE = Pattern.compile("[A-Za-z0-9-]{1,36}");

    static {
        ContextRegistry.getInstance().registerThreadLocalAccessor(KEY,
                () -> MDC.get(KEY), id -> MDC.put(KEY, id), () -> MDC.remove(KEY));
    }

    /** WebFilter에서 넣으면, 필터 바깥에서 남기는 500 오류 로그에 번호가 빠진다 */
    @Bean
    HttpHandlerDecoratorFactory requestIdDecorator() {
        return handler -> (request, response) -> {
            String id = idFrom(request.getHeaders().getFirst(HEADER));
            response.getHeaders().set(HEADER, id);
            return handler.handle(request, response)
                    .contextWrite(context -> context.put(KEY, id));
        };
    }

    /** UUID.randomUUID()는 난수 파일을 읽느라 이벤트 루프를 잠깐 멈출 수 있어 쓰지 않는다 */
    private static String idFrom(String received) {
        return received != null && SAFE.matcher(received).matches()
                ? received
                : "%08x".formatted(ThreadLocalRandom.current().nextInt());
    }
}
