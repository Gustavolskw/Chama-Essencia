package com.chamaessencia.order;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.function.Predicate;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import com.chamaessencia.common.Discount;

class OrderRulesTest {

    private static final Predicate<String> READY = "pronto"::equals;

    private static OrderLine line(String batchId, int quantity, Double price, String... codes) {
        OrderLine l = new OrderLine();
        l.setBatchId(batchId);
        l.setQuantity(quantity);
        l.setUnitPrice(price);
        l.setCandleCodes(List.of(codes));
        return l;
    }

    private static Order order(double discount, OrderLine... lines) {
        Order o = new Order();
        o.setLines(new ArrayList<>(List.of(lines)));
        o.setDiscountType(Discount.Type.AMOUNT);
        o.setDiscountValue(discount);
        return o;
    }

    @Test
    void pedidoComVelasProntasEPrecificadasPodeFicarPronto() {
        Order o = order(5, line("pronto", 2, 20.0, "1-01", "1-02"));
        assertTrue(OrderRules.readyBlockers(o, READY).isEmpty());
    }

    @Test
    void itemSemPacoteOuEmProducaoBloqueia() {
        Order o = order(0, line(null, 3, null), line("producao", 2, null));
        List<String> problems = OrderRules.readyBlockers(o, READY);
        assertEquals(2, problems.size());
        assertTrue(problems.get(0).startsWith("3 vela(s) ainda sem pacote"));
        assertTrue(problems.get(1).startsWith("2 vela(s) em pacote"));
    }

    @Test
    void velaProntaSemPrecoOuSemReservaBloqueia() {
        assertFalse(OrderRules.readyBlockers(order(0, line("pronto", 1, null, "1-01")), READY).isEmpty());
        assertFalse(OrderRules.readyBlockers(order(0, line("pronto", 2, 20.0, "1-01")), READY).isEmpty());
        // Antes de reservar, a falta de códigos não conta.
        assertTrue(OrderRules.pendingBlockers(order(0, line("pronto", 2, 20.0)), READY).isEmpty());
    }

    @Test
    void precoZeroValeComoBrinde() {
        assertTrue(OrderRules.readyBlockers(order(0, line("pronto", 1, 0.0, "1-01")), READY).isEmpty());
    }

    @Test
    void descontoMaiorQueOsItensBloqueia() {
        Order o = order(50, line("pronto", 2, 20.0, "1-01", "1-02"));
        assertEquals(List.of("o desconto é maior que o valor dos itens"), OrderRules.readyBlockers(o, READY));
    }

    @Test
    void soProntoViraVendido() {
        for (OrderStatus s : OrderStatus.values()) {
            assertEquals(s == OrderStatus.PRONTO, s.next().contains(OrderStatus.VENDIDO), s.name());
        }
    }

    @ParameterizedTest
    @EnumSource(value = OrderStatus.class, names = {"VENDIDO", "CANCELADO"})
    void pedidoEncerradoNaoTemProximoStatus(OrderStatus status) {
        assertTrue(status.next().isEmpty());
        assertFalse(status.isOpen());
    }

    @Test
    void statusEmAbertoPodemSerCancelados() {
        Set<OrderStatus> open = EnumSet.of(OrderStatus.ABERTO, OrderStatus.EM_PRODUCAO, OrderStatus.PRONTO);
        open.forEach(s -> {
            assertTrue(s.isOpen());
            assertTrue(s.next().contains(OrderStatus.CANCELADO));
        });
    }

    @Test
    void telefoneEhOpcionalMasValidado() {
        assertTrue(OrderRules.validPhone(null));
        assertTrue(OrderRules.validPhone("  "));
        assertTrue(OrderRules.validPhone("(47) 99999-1234"));
        assertTrue(OrderRules.validPhone("+55 47 99999-1234"));
        assertFalse(OrderRules.validPhone("123"));
        assertFalse(OrderRules.validPhone("ligar depois"));
        assertFalse(OrderRules.validPhone("4799999123456789012"));
    }

    @Test
    void descontoEmPorcentagemNuncaPassaDosItens() {
        Order o = order(0, line("pronto", 2, 17.0, "1-01", "1-02"));
        o.setDiscountType(Discount.Type.PERCENT);
        o.setDiscountValue(10);
        assertEquals(3.40, o.discountAmount(), 1e-9);
        assertTrue(OrderRules.readyBlockers(o, READY).isEmpty());
    }

    @Test
    void contatoPorWhatsappOuInstagram() {
        assertEquals(null, OrderRules.contactProblem(null, null));
        assertEquals(null, OrderRules.contactProblem(ContactChannel.INSTAGRAM, ""), "só o canal já basta");
        assertEquals(null, OrderRules.contactProblem(ContactChannel.INSTAGRAM, "@chama.e_essencia"));
        assertEquals(null, OrderRules.contactProblem(ContactChannel.WHATSAPP, "(47) 99999-1234"));
        assertFalse(OrderRules.contactProblem(null, "@alguem") == null, "contato sem canal");
        assertFalse(OrderRules.contactProblem(ContactChannel.WHATSAPP, "@alguem") == null);
        assertFalse(OrderRules.contactProblem(ContactChannel.INSTAGRAM, "me chama depois") == null);
        assertEquals("@maria", OrderRules.normalizeContact(ContactChannel.INSTAGRAM, " maria "));
        assertEquals("47 99999-1234", OrderRules.normalizeContact(ContactChannel.WHATSAPP, "47 99999-1234"));
    }

    @Test
    void atrasoSoContaSemEntregaEForaDosCancelados() {
        LocalDate today = LocalDate.of(2026, 11, 28);
        Order o = order(0, line(null, 1, null));
        o.setDueDate(today.minusDays(1));
        assertTrue(o.isLate(today));
        o.setDueDate(today);
        assertFalse(o.isLate(today), "no dia combinado ainda não está atrasado");
        o.setDueDate(today.minusDays(1));
        o.setDeliveredDate(today);
        assertFalse(o.isLate(today));
        o.setDeliveredDate(null);
        o.setStatus(OrderStatus.CANCELADO);
        assertFalse(o.isLate(today));
    }
}
