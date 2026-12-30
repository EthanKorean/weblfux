package study.webflux.order;

public class UnknownProductException extends RuntimeException {

    public UnknownProductException(String product) {
        super("없는 상품입니다: " + product);
    }
}
