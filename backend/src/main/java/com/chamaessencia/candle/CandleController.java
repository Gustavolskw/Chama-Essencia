package com.chamaessencia.candle;

import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.chamaessencia.order.Order;
import com.chamaessencia.order.OrderRepository;
import com.chamaessencia.production.ProductionBatch;
import com.chamaessencia.production.ProductionBatchRepository;
import com.chamaessencia.sale.Sale;
import com.chamaessencia.sale.SaleRepository;

/** Estoque de velas prontas, com o rastreio de cada uma (pedido e venda). */
@RestController
@RequestMapping("/api/candles")
public class CandleController {

    public record CandleView(String code, String batchId, long batchNumber, String batchName, LocalDate finishedAt,
                             Candle.Status status, double unitPrice, Double soldPrice, String orderId,
                             Long orderNumber, String saleId, Long saleNumber, String customer) {
    }

    private final CandleService candles;
    private final ProductionBatchRepository batches;
    private final OrderRepository orders;
    private final SaleRepository sales;

    public CandleController(CandleService candles, ProductionBatchRepository batches, OrderRepository orders,
                            SaleRepository sales) {
        this.candles = candles;
        this.batches = batches;
        this.orders = orders;
        this.sales = sales;
    }

    @GetMapping
    public List<CandleView> list(@RequestParam(required = false) String batchId) {
        Map<String, ProductionBatch> batchById = batches.findAll().stream()
                .collect(Collectors.toMap(ProductionBatch::getId, b -> b));
        Map<String, Order> orderById = orders.findAll().stream().collect(Collectors.toMap(Order::getId, o -> o));
        Map<String, Sale> saleById = sales.findAll().stream().collect(Collectors.toMap(Sale::getId, s -> s));
        List<Candle> list = batchId == null || batchId.isBlank() ? candles.all() : candles.ofBatch(batchId);
        return list.stream()
                .sorted(Comparator.comparingLong(Candle::getBatchNumber).reversed().thenComparingInt(Candle::getSeq))
                .map(c -> {
                    ProductionBatch b = batchById.get(c.getBatchId());
                    Order o = c.getOrderId() == null ? null : orderById.get(c.getOrderId());
                    Sale s = c.getSaleId() == null ? null : saleById.get(c.getSaleId());
                    String customer = s != null ? s.getCustomer() : o != null ? o.getCustomer() : null;
                    return new CandleView(c.code(), c.getBatchId(), c.getBatchNumber(), c.getBatchName(),
                            b == null ? null : b.getFinishedAt(), c.getStatus(), c.getUnitPrice(), c.getSoldPrice(),
                            c.getOrderId(), o == null ? null : o.getNumber(), c.getSaleId(),
                            s == null ? null : s.getNumber(), customer);
                })
                .toList();
    }
}
