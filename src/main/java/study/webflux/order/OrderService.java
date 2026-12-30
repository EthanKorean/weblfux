package study.webflux.order;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import reactor.core.publisher.Mono;

@Service
public class OrderService {

    private final OrderRepository orders;
    private final StockRepository stock;

    public OrderService(OrderRepository orders, StockRepository stock) {
        this.orders = orders;
        this.stock = stock;
    }

    /** 주문을 저장하고 재고를 줄인다. 중간에 실패하면 저장한 주문도 취소된다 */
    @Transactional
    public Mono<Order> place(NewOrder request) {
        return saveAndDecrease(request);
    }

    /** 실전 실험 1의 비교용: 트랜잭션이 없어, 재고가 부족해도 주문이 남는다 */
    public Mono<Order> placeWithoutTransaction(NewOrder request) {
        return saveAndDecrease(request);
    }

    public Mono<Order> find(long id) {
        return orders.findById(id)
                .switchIfEmpty(Mono.error(() -> new OrderNotFoundException(id)));
    }

    private Mono<Order> saveAndDecrease(NewOrder request) {
        return orders.save(new Order(null, request.product(), request.quantity()))
                .flatMap(saved -> stock.decrease(request.product(), request.quantity())
                        .flatMap(rows -> rows == 1
                                ? Mono.just(saved)
                                : failure(request.product())));
    }

    /** 재고를 줄이지 못한 이유를 예외로 알린다 */
    private Mono<Order> failure(String product) {
        return stock.exists(product).flatMap(exists -> Mono.error(exists
                ? new OutOfStockException(product)
                : new UnknownProductException(product)));
    }
}
