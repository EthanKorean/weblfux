package study.webflux.order;

public class OrderNotFoundException extends RuntimeException {

    public OrderNotFoundException(long id) {
        super(id + "번 주문이 없습니다");
    }
}
