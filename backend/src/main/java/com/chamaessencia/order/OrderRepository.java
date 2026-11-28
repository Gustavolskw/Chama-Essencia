package com.chamaessencia.order;

import java.util.Collection;
import java.util.List;

import org.springframework.data.mongodb.repository.MongoRepository;

public interface OrderRepository extends MongoRepository<Order, String> {

    List<Order> findByStatusIn(Collection<OrderStatus> statuses);

    default List<Order> findOpen() {
        return findByStatusIn(List.of(OrderStatus.ABERTO, OrderStatus.EM_PRODUCAO, OrderStatus.PRONTO));
    }
}
