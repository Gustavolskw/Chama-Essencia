package com.chamaessencia.sale;

import java.util.List;

/**
 * Velas de um pacote vendidas na venda (o pacote dá o custo de produção de cada vela).
 *
 * @param candleCodes quais velas do estoque saíram (ex.: "5-01")
 */
public record SaleItem(String batchId, String batchName, int quantity, double unitPrice, List<String> candleCodes) {

    public SaleItem {
        // Vendas antigas não tinham o campo.
        candleCodes = candleCodes == null ? List.of() : List.copyOf(candleCodes);
    }

    public SaleItem withCandleCodes(List<String> codes) {
        return new SaleItem(batchId, batchName, quantity, unitPrice, codes);
    }

    public double total() {
        return quantity * unitPrice;
    }
}
