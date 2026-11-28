package com.chamaessencia.production;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;
import java.util.stream.Collectors;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.chamaessencia.candle.CandleService;
import com.chamaessencia.common.ApiException;
import com.chamaessencia.common.Dates;
import com.chamaessencia.common.InventoryLock;
import com.chamaessencia.order.Order;
import com.chamaessencia.order.OrderAllocation;
import com.chamaessencia.order.OrderAllocation.Share;
import com.chamaessencia.order.OrderLine;
import com.chamaessencia.order.OrderRepository;
import com.chamaessencia.order.OrderReservations;
import com.chamaessencia.production.BatchDtos.BatchView;
import com.chamaessencia.production.BatchDtos.FinishPreview;
import com.chamaessencia.production.BatchDtos.FinishRequest;
import com.chamaessencia.production.BatchService.Usage;

/**
 * Conclusão do pacote: Em produção → Pronto (com ou sem perdas parciais) ou Perda total. É definitiva: um
 * pacote concluído não volta, não muda e não é removido.
 */
@Service
public class ProductionFlowService {

    private final BatchService batchService;
    private final ProductionBatchRepository batches;
    private final OrderRepository orders;
    private final OrderReservations reservations;
    private final CandleService candles;
    private final InventoryLock lock;

    public ProductionFlowService(BatchService batchService, ProductionBatchRepository batches, OrderRepository orders,
                                 OrderReservations reservations, CandleService candles, InventoryLock lock) {
        this.batchService = batchService;
        this.batches = batches;
        this.orders = orders;
        this.reservations = reservations;
        this.candles = candles;
        this.lock = lock;
    }

    public FinishPreview preview(String id, int goodQuantity) {
        ProductionBatch b = batchInProduction(id);
        requireValidQuantity(b, goodQuantity);
        return previewOf(OrderAllocation.distribute(orders.findOpen(), id, goodQuantity));
    }

    public BatchView finish(String id, FinishRequest req) {
        return lock.run(() -> doFinish(id, req));
    }

    private BatchView doFinish(String id, FinishRequest req) {
        ProductionBatch b = batchInProduction(id);
        requireValidQuantity(b, req.goodQuantity());
        if (req.goodQuantity() == 0 && !req.totalLoss()) {
            throw ApiException.badRequest("Nenhuma vela boa significa perda total: confirme marcando a perda total.");
        }
        if (req.goodQuantity() > 0 && req.totalLoss()) {
            throw ApiException.badRequest("Para perda total, a quantidade de velas boas deve ser zero.");
        }
        if (req.date().isAfter(Dates.today())) {
            throw ApiException.badRequest("A data de conclusão não pode ser futura.");
        }

        List<Order> open = orders.findOpen();
        List<Share> shares = OrderAllocation.distribute(open, id, req.goodQuantity());
        FinishPreview impact = previewOf(shares);
        boolean differs = req.expectedReleased() == null
                ? impact.released() > 0
                : req.expectedReleased() != impact.released();
        if (differs) {
            throw new ApiException(HttpStatus.CONFLICT, "Esta conclusão vai devolver " + impact.released()
                    + " vela(s) reservada(s) em pedidos para \"a produzir\". Confira os pedidos afetados e confirme.");
        }

        b.setStatus(req.totalLoss() ? ProductionBatch.Status.PERDA_TOTAL : ProductionBatch.Status.PRONTO);
        b.setGoodQuantity(req.goodQuantity());
        b.setFinishedAt(req.date());
        b.setUpdatedAt(Instant.now());
        BatchView view = BatchService.view(b, new Usage(0, impact.reserved() - impact.released()), Map.of());

        candles.deleteBatch(id);
        candles.create(id, b.getNumber(), b.getName(), b.capacity(), view.salePrice());
        batches.save(b);
        updateOrders(b, view.salePrice(), shares,
                open.stream().collect(Collectors.toMap(Order::getId, o -> o)));
        return batchService.get(id);
    }

    /**
     * Aplica a conclusão nos pedidos que aguardavam o pacote: os atendidos recebem as velas e o preço do
     * pacote; o que faltar volta para "a produzir".
     */
    private void updateOrders(ProductionBatch b, double price, List<Share> shares, Map<String, Order> byId) {
        Predicate<String> ready = batchId -> batches.findById(batchId).map(ProductionBatch::isReady).orElse(false);
        for (Share share : shares) {
            Order order = byId.get(share.orderId());
            OrderAllocation.keep(order, b.getId(), share.kept());
            for (OrderLine line : order.getLines()) {
                if (b.getId().equals(line.getBatchId())) {
                    line.setUnitPrice(price);
                }
            }
            reservations.apply(order, ready);
            if (share.kept() > 0) {
                order.addEvent("sistema", share.kept() + " vela(s) do pacote nº " + b.getNumber()
                        + " prontas e reservadas");
            }
            if (share.released() > 0) {
                order.addEvent("sistema", "Pacote nº " + b.getNumber()
                        + (b.isReady() ? " concluído com perdas: " : " teve perda total: ")
                        + share.released() + " vela(s) voltaram para \"a produzir\"");
            }
            order.touch();
            orders.save(order);
        }
    }

    private ProductionBatch batchInProduction(String id) {
        ProductionBatch b = batchService.batch(id);
        if (b.isConcluded()) {
            throw ApiException.badRequest("Este pacote já foi concluído e não pode mais ser alterado.");
        }
        return b;
    }

    private static void requireValidQuantity(ProductionBatch b, int good) {
        if (good < 0) {
            throw ApiException.badRequest("A quantidade de velas boas não pode ser negativa.");
        }
        if (good > b.getQuantity()) {
            throw ApiException.badRequest("O pacote é de " + b.getQuantity() + " velas; não é possível concluir com "
                    + good + ". Se produziu mais, aumente a quantidade do pacote antes.");
        }
    }

    private static FinishPreview previewOf(List<Share> shares) {
        return new FinishPreview(shares.stream().mapToInt(Share::reserved).sum(),
                shares.stream().mapToInt(Share::released).sum(), shares);
    }
}
