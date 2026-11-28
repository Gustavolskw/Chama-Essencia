package com.chamaessencia.order;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

/**
 * Divide as velas de um pacote entre os pedidos que o reservaram. Quando faltam velas (perdas), os pedidos
 * mais antigos são atendidos primeiro e o que faltar volta para "a produzir".
 */
public final class OrderAllocation {

    /** Parte de um pedido: quanto tinha reservado e quanto continua atendido pelo pacote. */
    public record Share(String orderId, long orderNumber, String customer, int reserved, int kept) {
        public int released() {
            return reserved - kept;
        }
    }

    private OrderAllocation() {
    }

    public static List<Share> distribute(List<Order> openOrders, String batchId, int available) {
        int remaining = Math.max(0, available);
        List<Share> shares = new ArrayList<>();
        List<Order> oldestFirst = openOrders.stream()
                .sorted(Comparator.comparing(Order::getOrderDate).thenComparingLong(Order::getNumber))
                .toList();
        for (Order order : oldestFirst) {
            int reserved = order.getLines().stream()
                    .filter(l -> batchId.equals(l.getBatchId()))
                    .mapToInt(OrderLine::getQuantity)
                    .sum();
            if (reserved == 0) {
                continue;
            }
            int kept = Math.min(reserved, remaining);
            remaining -= kept;
            shares.add(new Share(order.getId(), order.getNumber(), order.getCustomer(), reserved, kept));
        }
        return shares;
    }

    /**
     * Deixa no pedido só {@code kept} velas do pacote. Um item atendido em parte é dividido: a parte sem vela
     * vira um novo item "a produzir", sem pacote e sem preço.
     */
    public static void keep(Order order, String batchId, int kept) {
        int left = kept;
        List<OrderLine> result = new ArrayList<>();
        for (OrderLine line : order.getLines()) {
            if (!batchId.equals(line.getBatchId())) {
                result.add(line);
                continue;
            }
            int take = Math.min(line.getQuantity(), left);
            left -= take;
            if (take == 0) {
                line.unlink();
                result.add(line);
            } else if (take == line.getQuantity()) {
                result.add(line);
            } else {
                OrderLine rest = new OrderLine();
                rest.setLineId(UUID.randomUUID().toString());
                rest.setProductName(line.getProductName());
                rest.setNote(line.getNote());
                rest.setQuantity(line.getQuantity() - take);
                line.setQuantity(take);
                result.add(line);
                result.add(rest);
            }
        }
        order.setLines(result);
    }
}
