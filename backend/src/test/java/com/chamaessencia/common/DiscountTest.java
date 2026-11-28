package com.chamaessencia.common;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;

class DiscountTest {

    @Test
    void dezPorCentoSobreDuasVelasDeDezessete() {
        // Exemplo da loja: 2 × 17,00 = 34,00; 10% = 3,40; total 30,60.
        double subtotal = 2 * 17.0;
        double discount = Discount.amount(Discount.Type.PERCENT, 10, subtotal);
        assertEquals(3.40, discount, 1e-9);
        assertEquals(30.60, Num.money(subtotal - discount), 1e-9);
    }

    @Test
    void descontoEmReaisEhOProprioValor() {
        assertEquals(5.0, Discount.amount(Discount.Type.AMOUNT, 5, 34), 1e-9);
    }

    @Test
    void porcentagemArredondaEmCentavos() {
        assertEquals(4.17, Discount.amount(Discount.Type.PERCENT, 12.5, 33.33), 1e-9);
    }

    @Test
    void semValorNaoHaDesconto() {
        assertEquals(0, Discount.amount(null, 0, 34), 1e-9);
        assertDoesNotThrow(() -> Discount.validate(null, 0));
    }

    @Test
    void entradasInvalidasSaoRecusadas() {
        assertThrows(ApiException.class, () -> Discount.validate(Discount.Type.AMOUNT, -1));
        assertThrows(ApiException.class, () -> Discount.validate(Discount.Type.PERCENT, 100.01));
        assertThrows(ApiException.class, () -> Discount.validate(null, 10), "valor sem dizer se é % ou R$");
        assertDoesNotThrow(() -> Discount.validate(Discount.Type.PERCENT, 100));
    }
}
