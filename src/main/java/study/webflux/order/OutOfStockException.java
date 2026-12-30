package study.webflux.order;

public class OutOfStockException extends RuntimeException {

    public OutOfStockException(String product) {
        super(product + "의 재고가 부족합니다");
    }
}
