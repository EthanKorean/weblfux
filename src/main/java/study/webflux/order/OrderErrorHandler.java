package study.webflux.order;

import java.util.Map;
import java.util.stream.Collectors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.validation.FieldError;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.bind.support.WebExchangeBindException;
import org.springframework.web.server.ServerWebInputException;

/** 예외를 HTTP 상태 코드와 본문(ProblemDetail, RFC 9457)으로 바꾼다 */
@RestControllerAdvice(assignableTypes = OrderController.class)
public class OrderErrorHandler {

    private static final Logger log = LoggerFactory.getLogger(OrderErrorHandler.class);

    /** @Valid 검사에 걸림. 어느 항목이 왜 틀렸는지 함께 알려 준다 */
    @ExceptionHandler
    ProblemDetail invalid(WebExchangeBindException e) {
        ProblemDetail problem = problem(HttpStatus.BAD_REQUEST, "입력값을 확인하세요");
        Map<String, String> fields = e.getFieldErrors().stream()
                .collect(Collectors.toMap(FieldError::getField, FieldError::getDefaultMessage,
                        (first, second) -> first));
        problem.setProperty("fields", fields);
        return problem;
    }

    /** JSON 형식이 잘못됐거나 숫자 자리에 글자가 옴 */
    @ExceptionHandler
    ProblemDetail unreadable(ServerWebInputException e) {
        return problem(HttpStatus.BAD_REQUEST, "요청 형식이 올바르지 않습니다");
    }

    /** 지원하지 않는 Content-Type(415)처럼 Spring이 상태 코드를 정한 예외. 그 코드를 그대로 쓴다 */
    @ExceptionHandler
    ProblemDetail decidedBySpring(ErrorResponseException e) {
        return e.getBody();
    }

    @ExceptionHandler
    ProblemDetail notFound(OrderNotFoundException e) {
        return problem(HttpStatus.NOT_FOUND, e.getMessage());
    }

    @ExceptionHandler
    ProblemDetail unknownProduct(UnknownProductException e) {
        return problem(HttpStatus.BAD_REQUEST, e.getMessage());
    }

    @ExceptionHandler
    ProblemDetail outOfStock(OutOfStockException e) {
        return problem(HttpStatus.CONFLICT, e.getMessage());
    }

    /** 예상하지 못한 오류. 자세한 내용은 로그에만 남기고 사용자에게는 알리지 않는다 */
    @ExceptionHandler
    ProblemDetail unexpected(Exception e) {
        log.error("주문 API에서 예상하지 못한 오류", e);
        return problem(HttpStatus.INTERNAL_SERVER_ERROR, "잠시 후 다시 시도하세요");
    }

    private static ProblemDetail problem(HttpStatus status, String detail) {
        return ProblemDetail.forStatusAndDetail(status, detail);
    }
}
