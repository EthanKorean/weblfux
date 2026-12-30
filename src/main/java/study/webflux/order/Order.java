package study.webflux.order;

import org.springframework.data.annotation.Id;
import org.springframework.data.relational.core.mapping.Table;

/** 주문. id가 null이면 save()가 INSERT를, 값이 있으면 UPDATE를 실행한다 */
@Table("orders")
public record Order(@Id Long id, String product, int quantity) {}
