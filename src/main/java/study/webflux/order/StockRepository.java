package study.webflux.order;

import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;

import reactor.core.publisher.Mono;

@Repository
public class StockRepository {

    private final DatabaseClient db;

    public StockRepository(DatabaseClient db) {
        this.db = db;
    }

    /** 재고가 충분할 때만 줄인다. 바뀐 줄이 0개면 재고가 부족하거나 없는 상품이다 */
    public Mono<Long> decrease(String product, int quantity) {
        return db.sql("""
                        UPDATE stock SET quantity = quantity - :quantity
                        WHERE product = :product AND quantity >= :quantity""")
                .bind("quantity", quantity)
                .bind("product", product)
                .fetch()
                .rowsUpdated();
    }

    public Mono<Boolean> exists(String product) {
        return db.sql("SELECT 1 FROM stock WHERE product = :product")
                .bind("product", product)
                .fetch()
                .first()
                .hasElement();
    }
}
