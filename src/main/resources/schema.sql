CREATE TABLE orders (
    id       BIGINT AUTO_INCREMENT PRIMARY KEY,
    product  VARCHAR(50) NOT NULL,
    quantity INT         NOT NULL
);

CREATE TABLE stock (
    product  VARCHAR(50) PRIMARY KEY,
    quantity INT NOT NULL
);

INSERT INTO stock (product, quantity) VALUES ('키보드', 1000000), ('한정판 마우스', 0);
