package com.chamaessencia.order;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.Test;

class OrderAllocationTest {

    private static OrderLine line(String batchId, int quantity) {
        OrderLine l = new OrderLine();
        l.setLineId("l" + batchId + quantity);
        l.setProductName("Vela");
        l.setBatchId(batchId);
        l.setQuantity(quantity);
        return l;
    }

    private static Order order(String id, long number, LocalDate date, OrderLine... lines) {
        Order o = new Order();
        o.setId(id);
        o.setNumber(number);
        o.setOrderDate(date);
        o.setCustomer("Cliente " + number);
        o.setLines(new ArrayList<>(List.of(lines)));
        return o;
    }

    private static final LocalDate DAY = LocalDate.of(2026, 11, 20);

    @Test
    void pedidosMaisAntigosSaoAtendidosPrimeiro() {
        Order newer = order("b", 2, DAY.plusDays(1), line("p", 3));
        Order older = order("a", 5, DAY, line("p", 2));
        List<OrderAllocation.Share> shares = OrderAllocation.distribute(List.of(newer, older), "p", 3);
        assertEquals(List.of("a", "b"), shares.stream().map(OrderAllocation.Share::orderId).toList());
        assertEquals(List.of(2, 1), shares.stream().map(OrderAllocation.Share::kept).toList());
        assertEquals(List.of(0, 2), shares.stream().map(OrderAllocation.Share::released).toList());
    }

    @Test
    void mesmaDataDesempataPeloNumeroEIgnoraOutrosPacotes() {
        Order second = order("b", 2, DAY, line("p", 1));
        Order first = order("a", 1, DAY, line("p", 1), line("outro", 9));
        Order unrelated = order("c", 3, DAY, line("outro", 1));
        List<OrderAllocation.Share> shares = OrderAllocation.distribute(List.of(second, first, unrelated), "p", 1);
        assertEquals(List.of("a", "b"), shares.stream().map(OrderAllocation.Share::orderId).toList());
        assertEquals(1, shares.get(0).kept());
        assertEquals(0, shares.get(1).kept());
    }

    @Test
    void itemAtendidoEmParteEhDividido() {
        Order o = order("a", 1, DAY, line("p", 4), line("outro", 2));
        o.getLines().get(0).setUnitPrice(10.0);
        OrderAllocation.keep(o, "p", 3);
        assertEquals(3, o.getLines().size());
        assertEquals(3, o.getLines().get(0).getQuantity());
        assertEquals("p", o.getLines().get(0).getBatchId());
        assertEquals(1, o.getLines().get(1).getQuantity());
        assertNull(o.getLines().get(1).getBatchId());
        assertNull(o.getLines().get(1).getUnitPrice());
        assertEquals("outro", o.getLines().get(2).getBatchId());
        assertEquals(6, o.candles(), "a quantidade pedida não muda");
    }

    @Test
    void perdaTotalDevolveTudoParaAProduzir() {
        Order o = order("a", 1, DAY, line("p", 2), line("p", 5));
        OrderAllocation.keep(o, "p", 0);
        assertTrue(o.getLines().stream().allMatch(l -> l.getBatchId() == null && !l.priced()));
        assertEquals(7, o.candles());
    }

    @Test
    void variosItensDoMesmoPacoteSaoAtendidosEmOrdem() {
        Order o = order("a", 1, DAY, line("p", 2), line("p", 3));
        OrderAllocation.keep(o, "p", 3);
        assertEquals(List.of(2, 1, 2), o.getLines().stream().map(OrderLine::getQuantity).toList());
        assertEquals("p", o.getLines().get(1).getBatchId());
        assertNull(o.getLines().get(2).getBatchId());
    }
}
