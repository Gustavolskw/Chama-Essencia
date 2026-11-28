package com.chamaessencia.production;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Predicate;
import java.util.stream.Collectors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;

import com.chamaessencia.candle.Candle;
import com.chamaessencia.candle.CandleService;
import com.chamaessencia.candle.CandleService.Expected;
import com.chamaessencia.common.InventoryLock;
import com.chamaessencia.order.Order;
import com.chamaessencia.order.OrderAllocation;
import com.chamaessencia.order.OrderLine;
import com.chamaessencia.order.OrderRepository;
import com.chamaessencia.order.OrderReservations;
import com.chamaessencia.sale.Sale;
import com.chamaessencia.sale.SaleItem;
import com.chamaessencia.sale.SaleRepository;

/**
 * Roda a cada start:
 * <ol>
 *   <li>Converte pacotes criados antes do estoque de velas prontas: viram Pronto, ganham uma vela por unidade e
 *       as velas já vendidas são ligadas às vendas existentes (valores e vendas não mudam).</li>
 *   <li>Confere pedidos e velas contra os pacotes e as vendas e corrige o que estiver diferente (por exemplo,
 *       se o servidor tiver caído no meio de uma gravação).</li>
 * </ol>
 * É seguro repetir: um pacote só é marcado como convertido depois que tudo dele foi gravado.
 */
@Component
public class FinishedStockMigration implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(FinishedStockMigration.class);

    private final ProductionBatchRepository batches;
    private final SaleRepository sales;
    private final OrderRepository orders;
    private final OrderReservations reservations;
    private final CandleService candles;
    private final InventoryLock lock;

    public FinishedStockMigration(ProductionBatchRepository batches, SaleRepository sales, OrderRepository orders,
                                  OrderReservations reservations, CandleService candles, InventoryLock lock) {
        this.batches = batches;
        this.sales = sales;
        this.orders = orders;
        this.reservations = reservations;
        this.candles = candles;
        this.lock = lock;
    }

    @Override
    public void run(ApplicationArguments args) {
        lock.run(() -> {
            boolean converted = migrate();
            int fixed = reconcile();
            // Logo após a conversão é normal haver ajustes (é a conferência que liga as velas às vendas).
            if (fixed > 0 && !converted) {
                log.warn("Conferência de pedidos e velas prontas: {} registro(s) corrigido(s).", fixed);
            }
            return null;
        });
    }

    private boolean migrate() {
        List<ProductionBatch> old = batches.findAll().stream().filter(b -> b.getStatus() == null).toList();
        if (old.isEmpty()) {
            return false;
        }
        int totalCandles = 0;
        for (ProductionBatch b : old) {
            List<Sale> ofBatch = sales.findByItemsBatchId(b.getId()).stream()
                    .sorted(Comparator.comparing(Sale::getDate).thenComparingLong(Sale::getNumber))
                    .toList();
            int sold = BatchService.soldByBatch(ofBatch).getOrDefault(b.getId(), 0);
            if (sold > b.getQuantity()) {
                log.warn("Pacote nº {}: {} velas vendidas para {} produzidas. O estoque considera as vendidas.",
                        b.getNumber(), sold, b.getQuantity());
            }
            b.setStatus(ProductionBatch.Status.PRONTO);
            b.setGoodQuantity(Math.max(b.getQuantity(), sold));
            b.setFinishedAt(b.getDate());
            double price = BatchService.view(b, new BatchService.Usage(sold, 0), Map.of()).salePrice();

            candles.deleteBatch(b.getId());
            candles.create(b.getId(), b.getNumber(), b.getName(), b.capacity(), price);
            int next = 1;
            for (Sale sale : ofBatch) {
                List<SaleItem> items = new ArrayList<>();
                for (SaleItem item : sale.getItems()) {
                    if (!item.batchId().equals(b.getId())) {
                        items.add(item);
                        continue;
                    }
                    List<String> codes = new ArrayList<>();
                    for (int i = 0; i < item.quantity(); i++) {
                        codes.add(Candle.code(b.getNumber(), next++));
                    }
                    items.add(item.withCandleCodes(codes));
                }
                sale.setItems(items);
                sales.save(sale);
            }
            batches.save(b);
            totalCandles += b.capacity();
        }
        log.info("Conversão para o estoque de velas prontas: {} pacote(s), {} vela(s).", old.size(), totalCandles);
        return true;
    }

    private int reconcile() {
        List<ProductionBatch> all = batches.findAll();
        Map<String, ProductionBatch> byId = all.stream().collect(Collectors.toMap(ProductionBatch::getId, b -> b));
        Predicate<String> ready = id -> byId.containsKey(id) && byId.get(id).isReady();
        int fixed = reconcileOrders(all, byId);

        Map<String, Map<String, Expected>> expected = expectedCandles();
        // Itens de pacotes prontos sem as velas reservadas, ou citando velas que pertencem a outra venda/pedido.
        for (Order order : orders.findOpen()) {
            boolean broken = order.getLines().stream().anyMatch(l -> l.getBatchId() != null
                    && ready.test(l.getBatchId())
                    && (l.getCandleCodes().size() != l.getQuantity() || l.getCandleCodes().stream().anyMatch(code -> {
                        Expected e = expected.getOrDefault(l.getBatchId(), Map.of()).get(code);
                        return e == null || e.status() != Candle.Status.RESERVADA || !order.getId().equals(e.orderId());
                    })));
            if (!broken) {
                continue;
            }
            try {
                for (OrderLine l : order.getLines()) {
                    if (l.getBatchId() != null) {
                        l.setCandleCodes(l.getCandleCodes().stream().filter(code -> {
                            Expected e = expected.getOrDefault(l.getBatchId(), Map.of()).get(code);
                            return e != null && order.getId().equals(e.orderId());
                        }).toList());
                    }
                }
                reservations.apply(order, ready);
                order.addEvent("sistema", "Reservas de velas refeitas");
                order.touch();
                orders.save(order);
                fixed++;
            } catch (RuntimeException e) {
                // Um registro inconsistente não pode impedir o sistema de subir.
                log.error("Não foi possível refazer as reservas do pedido nº {}: {}", order.getNumber(), e.getMessage());
            }
        }

        Map<String, Map<String, Expected>> latest = expectedCandles();
        for (ProductionBatch b : all) {
            if (b.isReady()) {
                fixed += candles.reconcile(b.getId(), latest.getOrDefault(b.getId(), Map.of()));
            } else if (!candles.ofBatch(b.getId()).isEmpty()) {
                candles.deleteBatch(b.getId());
                fixed++;
            }
        }
        return fixed;
    }

    /**
     * Ajusta os pedidos em aberto à situação dos pacotes: um pacote concluído não atende mais velas do que
     * tem, e só há preço (o do pacote) em velas prontas.
     */
    private int reconcileOrders(List<ProductionBatch> all, Map<String, ProductionBatch> byId) {
        Map<String, Order> open = orders.findOpen().stream().collect(Collectors.toMap(Order::getId, o -> o));
        Set<String> changed = new HashSet<>();
        Map<String, Integer> sold = BatchService.soldByBatch(sales.findAll());
        Map<String, Double> prices = new HashMap<>();
        for (ProductionBatch b : all) {
            if (!b.isConcluded()) {
                continue;
            }
            prices.put(b.getId(), BatchService.view(b, BatchService.Usage.NONE, Map.of()).salePrice());
            int free = b.capacity() - sold.getOrDefault(b.getId(), 0);
            for (OrderAllocation.Share share
                    : OrderAllocation.distribute(List.copyOf(open.values()), b.getId(), free)) {
                if (share.released() > 0) {
                    Order order = open.get(share.orderId());
                    OrderAllocation.keep(order, b.getId(), share.kept());
                    order.addEvent("sistema", "Pacote nº " + b.getNumber() + " não tem velas para tudo: "
                            + share.released() + " vela(s) voltaram para \"a produzir\"");
                    changed.add(order.getId());
                }
            }
        }
        for (Order order : open.values()) {
            for (OrderLine line : order.getLines()) {
                ProductionBatch b = line.getBatchId() == null ? null : byId.get(line.getBatchId());
                Double price = b != null && b.isReady() ? prices.get(b.getId()) : null;
                if (!Objects.equals(line.getUnitPrice(), price)) {
                    line.setUnitPrice(price);
                    changed.add(order.getId());
                }
                if (price == null && !line.getCandleCodes().isEmpty()) {
                    line.setCandleCodes(List.of());
                    changed.add(order.getId());
                }
            }
        }
        for (String id : changed) {
            Order order = open.get(id);
            order.touch();
            orders.save(order);
        }
        return changed.size();
    }

    /** O que cada vela deveria ser, segundo as vendas e os pedidos em aberto. */
    private Map<String, Map<String, Expected>> expectedCandles() {
        Map<String, Map<String, Expected>> expected = new HashMap<>();
        for (Sale sale : sales.findAll()) {
            for (SaleItem item : sale.getItems()) {
                for (String code : item.candleCodes()) {
                    expected.computeIfAbsent(item.batchId(), k -> new HashMap<>()).put(code,
                            new Expected(Candle.Status.VENDIDA, sale.getOrderId(), sale.getId(), item.unitPrice()));
                }
            }
        }
        for (Order order : orders.findOpen()) {
            for (OrderLine line : order.getLines()) {
                for (String code : line.getCandleCodes()) {
                    expected.computeIfAbsent(line.getBatchId(), k -> new HashMap<>()).putIfAbsent(code,
                            new Expected(Candle.Status.RESERVADA, order.getId(), null, null));
                }
            }
        }
        return expected;
    }
}
