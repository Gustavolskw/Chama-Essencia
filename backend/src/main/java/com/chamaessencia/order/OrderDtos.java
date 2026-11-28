package com.chamaessencia.order;

import java.time.LocalDate;
import java.util.List;

import com.chamaessencia.common.Discount;
import com.chamaessencia.production.BatchDtos.BatchRequest;
import com.chamaessencia.sale.Sale;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public final class OrderDtos {

    private OrderDtos() {
    }

    public record LineRequest(
            /** Presente quando é um item que já existia no pedido. */
            @Size(max = 40) String lineId,
            @Size(max = 100) String productName,
            @Size(max = 300) String note,
            @Min(value = 1, message = "a quantidade deve ser pelo menos 1")
            @Max(value = 10_000, message = "quantidade muito alta") int quantity,
            /** O preço não é informado: é sempre o do pacote concluído. */
            String batchId) {
    }

    public record OrderRequest(
            @NotNull(message = "informe a data do pedido") LocalDate orderDate,
            @NotBlank(message = "informe o nome do cliente") @Size(max = 100) String customer,
            ContactChannel contactChannel,
            @Size(max = 40) String contact,
            LocalDate dueDate,
            LocalDate deliveredDate,
            /** Desconto do pedido: em % ou em R$. */
            Discount.Type discountType,
            double discountValue,
            @Size(max = 1000) String note,
            @NotEmpty(message = "inclua pelo menos um item no pedido") @Size(max = 200) List<@Valid @NotNull LineRequest> lines,
            /** Obrigatória ao alterar: versão que a tela carregou. */
            Long version,
            Long duplicatedFrom) {
    }

    public record StatusRequest(@NotNull OrderStatus status, @NotNull Long version) {
    }

    public record CancelRequest(@Size(max = 300) String reason, @NotNull Long version) {
    }

    public record SellRequest(
            @NotNull(message = "informe a data da venda") LocalDate saleDate,
            @NotNull(message = "informe a forma de pagamento") Sale.Payment payment,
            LocalDate deliveredDate,
            @NotNull Long version) {
    }

    public record ReverseRequest(@Size(max = 300) String reason, @NotNull Long version) {
    }

    public record DeliveryRequest(@NotNull(message = "informe a data de entrega") LocalDate deliveredDate,
                                  @NotNull Long version) {
    }

    /** "Produzir para este item": cria o pacote e já liga o item a ele. */
    public record ProduceRequest(@NotBlank String lineId, @NotNull Long version, @NotNull @Valid BatchRequest batch) {
    }

    public record ProduceResponse(OrderView order, String batchId, long batchNumber) {
    }

    /** Situação de cada item. */
    public enum Situation { A_PRODUZIR, EM_PRODUCAO, RESERVADA, VENDIDA, CANCELADA }

    public record LineView(
            String lineId,
            String productName,
            String note,
            int quantity,
            String batchId,
            Long batchNumber,
            String batchName,
            Situation situation,
            /** Preço de venda do pacote concluído (null enquanto não está pronta). */
            Double unitPrice,
            double total,
            List<String> candleCodes) {
    }

    public record OrderView(
            String id,
            long number,
            LocalDate orderDate,
            String customer,
            ContactChannel contactChannel,
            String contact,
            LocalDate dueDate,
            LocalDate deliveredDate,
            Discount.Type discountType,
            double discountValue,
            /** Desconto em reais. */
            double discount,
            String note,
            OrderStatus status,
            List<LineView> lines,
            List<Order.Event> history,
            int candles,
            /** Velas ainda sem preço (a produzir ou em produção). */
            int unpricedCandles,
            /** Soma dos itens prontos, pelo preço dos pacotes. */
            double subtotal,
            /** Subtotal menos desconto (parcial enquanto houver velas sem preço). */
            double total,
            /** O que impede marcar como Pronto. */
            List<String> readyBlockers,
            List<OrderStatus> nextStatuses,
            boolean late,
            boolean deliveredLate,
            String saleId,
            Long saleNumber,
            boolean saleReversed,
            String cancelReason,
            Long duplicatedFrom,
            long version) {
    }
}
