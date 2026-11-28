package com.chamaessencia.sale;

import java.time.LocalDate;
import java.util.List;

import com.chamaessencia.common.Discount;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public final class SaleDtos {

    private SaleDtos() {
    }

    /** O preço não é informado: a vela sai pelo valor de venda do pacote. */
    public record SaleItemRequest(
            @NotBlank String batchId,
            @Min(value = 1, message = "venda pelo menos 1 vela") int quantity) {
    }

    public record SaleRequest(
            @NotNull LocalDate date,
            @NotBlank(message = "informe para quem foi a venda") @Size(max = 100) String customer,
            @NotNull @Size(max = 50) List<@Valid SaleItemRequest> items,
            /** Desconto no total da venda: em % ou em R$. */
            Discount.Type discountType,
            double discountValue,
            @NotNull Sale.Payment payment,
            @Size(max = 500) String note) {
    }

    public record SaleItemView(
            String batchId,
            long batchNumber,
            String batchName,
            int quantity,
            double unitPrice,
            double total,
            double unitCost,
            double cost,
            List<String> candleCodes) {
    }

    public record SaleView(
            String id,
            long number,
            LocalDate date,
            String customer,
            List<SaleItemView> items,
            double subtotal,
            double discount,
            double total,
            /** Custo de produção das velas vendidas. */
            double cost,
            double profit,
            Sale.Payment payment,
            String note,
            int candles,
            /** Pedido de origem; vendas de pedido não podem ser editadas (só estornadas). */
            String orderId,
            Long orderNumber,
            /** Preenchido quando o desconto foi informado em porcentagem. */
            Double discountPercent) {
    }
}
