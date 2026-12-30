package study.webflux.order;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** 주문 요청의 본문 */
public record NewOrder(
        @NotBlank(message = "상품 이름을 입력하세요")
        @Size(max = 50, message = "상품 이름은 50자까지 입력할 수 있습니다") String product,
        @Min(value = 1, message = "1개 이상 주문하세요")
        @Max(value = 100, message = "한 번에 100개까지 주문할 수 있습니다") int quantity) {}
