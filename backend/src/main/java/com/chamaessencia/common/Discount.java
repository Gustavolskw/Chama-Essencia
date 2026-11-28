package com.chamaessencia.common;

/**
 * Desconto sobre o total de um pedido ou venda, em porcentagem ou em reais. O valor de cada vela nunca muda:
 * é sempre o do pacote de produção; o desconto é aplicado ao total.
 *
 * <pre>2 velas a R$ 17,00 = R$ 34,00; desconto de 10% = R$ 3,40; total R$ 30,60.</pre>
 */
public final class Discount {

    public enum Type { PERCENT, AMOUNT }

    private Discount() {
    }

    /** Valor do desconto em reais sobre o subtotal. */
    public static double amount(Type type, double value, double subtotal) {
        if (value <= 0) {
            return 0;
        }
        return Num.money(type == Type.PERCENT ? subtotal * value / 100.0 : value);
    }

    /** Confere o que foi informado (o limite em reais depende do subtotal e é conferido por quem chama). */
    public static void validate(Type type, double value) {
        if (value < 0) {
            throw ApiException.badRequest("O desconto não pode ser negativo.");
        }
        if (value > 0 && type == null) {
            throw ApiException.badRequest("Informe se o desconto é em porcentagem (%) ou em reais (R$).");
        }
        if (type == Type.PERCENT && value > 100) {
            throw ApiException.badRequest("O desconto não pode passar de 100%.");
        }
    }
}
