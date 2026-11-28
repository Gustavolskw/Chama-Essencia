package com.chamaessencia.order;

import java.util.List;
import java.util.function.Predicate;

import org.springframework.stereotype.Component;

import com.chamaessencia.candle.CandleService;
import com.chamaessencia.candle.CandleService.Demand;

/** Liga os itens de um pedido em aberto às velas prontas reservadas para ele. */
@Component
public class OrderReservations {

    private final CandleService candles;

    public OrderReservations(CandleService candles) {
        this.candles = candles;
    }

    /**
     * Refaz as reservas do pedido: itens de pacotes prontos recebem códigos de velas; os demais (sem pacote ou
     * em produção) não têm velas ainda — a quantidade deles já conta como reservada no pacote.
     */
    public void apply(Order order, Predicate<String> batchReady) {
        List<OrderLine> ready = order.getLines().stream()
                .filter(l -> l.getBatchId() != null && batchReady.test(l.getBatchId()))
                .toList();
        List<List<String>> codes = candles.replaceReservations(order.getId(), ready.stream()
                .map(l -> new Demand(l.getBatchId(), l.getQuantity(), l.getCandleCodes()))
                .toList());
        order.getLines().forEach(l -> {
            int index = ready.indexOf(l);
            l.setCandleCodes(index >= 0 ? codes.get(index) : List.of());
        });
    }

    public void release(Order order) {
        candles.releaseOrder(order.getId());
    }
}
