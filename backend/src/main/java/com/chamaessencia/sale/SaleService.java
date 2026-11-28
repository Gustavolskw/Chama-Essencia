package com.chamaessencia.sale;

import java.time.LocalDate;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

import org.bson.types.ObjectId;
import org.springframework.stereotype.Service;

import com.chamaessencia.candle.CandleService;
import com.chamaessencia.common.ApiException;
import com.chamaessencia.common.Discount;
import com.chamaessencia.common.InventoryLock;
import com.chamaessencia.common.Num;
import com.chamaessencia.common.SequenceService;
import com.chamaessencia.order.Order;
import com.chamaessencia.order.OrderLine;
import com.chamaessencia.order.OrderRepository;
import com.chamaessencia.production.BatchDtos.BatchView;
import com.chamaessencia.production.BatchService;
import com.chamaessencia.production.ProductionBatch;
import com.chamaessencia.sale.SaleDtos.SaleItemRequest;
import com.chamaessencia.sale.SaleDtos.SaleItemView;
import com.chamaessencia.sale.SaleDtos.SaleRequest;
import com.chamaessencia.sale.SaleDtos.SaleView;

/**
 * Vendas. Só saem velas do estoque de velas prontas. Vendas geradas por um pedido ficam travadas: para
 * desfazê-las usa-se o estorno do pedido.
 */
@Service
public class SaleService {

    private final SaleRepository sales;
    private final BatchService batches;
    private final SequenceService sequences;
    private final CandleService candles;
    private final OrderRepository orders;
    private final InventoryLock lock;

    public SaleService(SaleRepository sales, BatchService batches, SequenceService sequences, CandleService candles,
                       OrderRepository orders, InventoryLock lock) {
        this.sales = sales;
        this.batches = batches;
        this.sequences = sequences;
        this.candles = candles;
        this.orders = orders;
        this.lock = lock;
    }

    public List<SaleView> list(LocalDate from, LocalDate to) {
        Map<String, BatchView> byId = batches.viewsById();
        return sales.findAll().stream()
                .filter(s -> inRange(s.getDate(), from, to))
                .sorted(Comparator.comparing(Sale::getDate).thenComparing(Sale::getNumber).reversed())
                .map(s -> view(s, byId))
                .toList();
    }

    /** Nomes de quem já comprou ou fez pedido (sugestões de preenchimento). */
    public List<String> customers() {
        TreeSet<String> names = new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
        sales.findAll().forEach(s -> names.add(s.getCustomer()));
        orders.findAll().forEach(o -> names.add(o.getCustomer()));
        return new ArrayList<>(names);
    }

    public SaleView create(SaleRequest req) {
        return lock.run(() -> {
            Sale sale = new Sale();
            sale.setId(new ObjectId().toHexString());
            apply(sale, req, null);
            sale.setNumber(sequences.next("sale"));
            try {
                assignCandles(sale, Map.of());
                sales.save(sale);
            } catch (RuntimeException e) {
                candles.releaseSale(sale.getId());
                throw e;
            }
            return view(sale, batches.viewsById());
        });
    }

    public SaleView update(String id, SaleRequest req) {
        return lock.run(() -> {
            Sale sale = sale(id);
            requireManual(sale);
            List<SaleItem> previousItems = List.copyOf(sale.getItems());
            apply(sale, req, id);
            Map<String, List<String>> previous = codesByBatch(previousItems);
            candles.releaseSale(id);
            try {
                assignCandles(sale, previous);
                sales.save(sale);
            } catch (RuntimeException e) {
                candles.releaseSale(id);
                restoreCandles(id, previousItems);
                throw e;
            }
            return view(sale, batches.viewsById());
        });
    }

    public void delete(String id) {
        lock.run(() -> {
            Sale sale = sale(id);
            requireManual(sale);
            candles.releaseSale(id);
            sales.deleteById(id);
            return null;
        });
    }

    private Sale sale(String id) {
        return sales.findById(id).orElseThrow(() -> ApiException.notFound("Venda não encontrada."));
    }

    private static void requireManual(Sale sale) {
        if (sale.getOrderId() != null) {
            throw ApiException.badRequest("Esta venda veio do pedido nº " + sale.getOrderNumber()
                    + " e não pode ser alterada. Se houver erro, use Estornar.");
        }
    }

    // ------------------------------------------------------------------ vendas de pedidos (dentro da trava)

    /** Gera a venda de um pedido Pronto. Se ela já existir (falha anterior no meio), devolve a existente. */
    public Sale createForOrder(Order order, LocalDate date, Sale.Payment payment) {
        Sale existing = sales.findByOrderId(order.getId()).orElse(null);
        if (existing != null) {
            return existing;
        }
        Sale sale = new Sale();
        sale.setId(new ObjectId().toHexString());
        sale.setOrderId(order.getId());
        sale.setOrderNumber(order.getNumber());
        sale.setDate(date);
        sale.setCustomer(order.getCustomer());
        sale.setPayment(payment);
        sale.setDiscount(order.discountAmount());
        sale.setDiscountPercent(percentOf(order.getDiscountType(), order.getDiscountValue()));
        sale.setNote(order.getNote() == null ? null
                : order.getNote().substring(0, Math.min(order.getNote().length(), 500)));
        List<SaleItem> items = new ArrayList<>();
        for (OrderLine line : order.getLines()) {
            ProductionBatch b = batches.batch(line.getBatchId());
            items.add(new SaleItem(b.getId(), b.getName(), line.getQuantity(), Num.money(line.getUnitPrice()),
                    line.getCandleCodes()));
        }
        sale.setItems(items);
        sale.setNumber(sequences.next("sale"));
        // Grava primeiro: o índice único de orderId garante no máximo uma venda por pedido.
        sales.insert(sale);
        try {
            for (SaleItem item : items) {
                candles.sellReserved(item.batchId(), item.candleCodes(), order.getId(), sale.getId(), item.unitPrice());
            }
        } catch (RuntimeException e) {
            candles.releaseSale(sale.getId());
            sales.deleteById(sale.getId());
            throw e;
        }
        return sale;
    }

    /** Estorno: apaga a venda do pedido e devolve as velas ao disponível. */
    public void removeForOrder(String orderId) {
        sales.findByOrderId(orderId).ifPresent(sale -> {
            candles.releaseSale(sale.getId());
            sales.deleteById(sale.getId());
        });
    }

    // ------------------------------------------------------------------ regras

    private void apply(Sale sale, SaleRequest req, String saleId) {
        if (req.items().isEmpty()) {
            throw ApiException.badRequest("Inclua pelo menos um item na venda.");
        }
        // Velas já vendidas (sem contar a própria venda, ao editar) e reservadas em pedidos.
        Map<String, Integer> sold = BatchService.soldByBatch(
                sales.findAll().stream().filter(s -> !s.getId().equals(saleId)).toList());
        Map<String, Integer> reserved = BatchService.reservedByBatch(orders.findOpen(), null);
        // Ao editar, os itens que já estavam na venda mantêm o valor registrado nela.
        Map<String, Deque<Double>> recorded = new HashMap<>();
        if (saleId != null) {
            sale.getItems().forEach(i -> recorded.computeIfAbsent(i.batchId(), k -> new ArrayDeque<>()).add(i.unitPrice()));
        }
        Map<String, BatchView> views = batches.viewsById();
        Map<String, Integer> requested = new HashMap<>();
        List<SaleItem> items = new ArrayList<>();
        for (SaleItemRequest it : req.items()) {
            ProductionBatch b = batches.batch(it.batchId());
            if (!b.isReady()) {
                throw ApiException.badRequest("O pacote nº " + b.getNumber() + " (" + b.getName()
                        + ") ainda está em produção. Marque-o como Pronto para vender.");
            }
            int total = requested.merge(b.getId(), it.quantity(), Integer::sum);
            int held = reserved.getOrDefault(b.getId(), 0);
            int available = b.capacity() - sold.getOrDefault(b.getId(), 0) - held;
            if (total > available) {
                throw ApiException.badRequest("O pacote nº " + b.getNumber() + " (" + b.getName() + ") tem só "
                        + Math.max(0, available) + " vela(s) disponível(is)"
                        + (held > 0 ? " (" + held + " reservada(s) em pedidos)" : "") + ".");
            }
            Deque<Double> previous = recorded.get(b.getId());
            // O valor da vela é sempre o definido no pacote; descontos são sobre o total.
            double price = previous != null && !previous.isEmpty() ? previous.poll() : views.get(b.getId()).salePrice();
            items.add(new SaleItem(b.getId(), b.getName(), it.quantity(), price, List.of()));
        }
        double subtotal = items.stream().mapToDouble(SaleItem::total).sum();
        Discount.validate(req.discountType(), req.discountValue());
        double discountValue = Num.money(req.discountValue());
        double discount = Discount.amount(req.discountType(), discountValue, subtotal);
        if (discount > subtotal + Num.EPS) {
            throw ApiException.badRequest("O desconto não pode ser maior que o valor dos itens.");
        }
        sale.setDate(req.date());
        sale.setCustomer(req.customer().trim().replaceAll("\\s+", " "));
        sale.setItems(items);
        sale.setDiscount(discount);
        sale.setDiscountPercent(percentOf(req.discountType(), discountValue));
        sale.setPayment(req.payment());
        sale.setNote(req.note() == null || req.note().isBlank() ? null : req.note().trim());
    }

    private static Double percentOf(Discount.Type type, double value) {
        return type == Discount.Type.PERCENT && value > 0 ? value : null;
    }

    private void assignCandles(Sale sale, Map<String, List<String>> preferred) {
        List<SaleItem> withCodes = new ArrayList<>();
        for (SaleItem item : sale.getItems()) {
            withCodes.add(item.withCandleCodes(candles.sell(item.batchId(), item.quantity(), sale.getId(),
                    item.unitPrice(), preferred.getOrDefault(item.batchId(), List.of()))));
        }
        sale.setItems(withCodes);
    }

    private void restoreCandles(String saleId, List<SaleItem> items) {
        for (SaleItem item : items) {
            candles.sell(item.batchId(), item.quantity(), saleId, item.unitPrice(), item.candleCodes());
        }
    }

    private static Map<String, List<String>> codesByBatch(List<SaleItem> items) {
        Map<String, List<String>> codes = new HashMap<>();
        items.forEach(i -> codes.computeIfAbsent(i.batchId(), k -> new ArrayList<>()).addAll(i.candleCodes()));
        return codes;
    }

    /** Custo das velas vendidas = quantidade × custo de produção por vela do pacote. */
    public static SaleView view(Sale s, Map<String, BatchView> batchesById) {
        List<SaleItemView> items = new ArrayList<>();
        double cost = 0;
        for (SaleItem i : s.getItems()) {
            BatchView b = batchesById.get(i.batchId());
            double unitCost = b == null ? 0 : b.unitCost();
            cost += unitCost * i.quantity();
            items.add(new SaleItemView(i.batchId(), b == null ? 0 : b.number(), i.batchName(), i.quantity(),
                    i.unitPrice(), Num.money(i.total()), Num.unit(unitCost), Num.money(unitCost * i.quantity()),
                    i.candleCodes()));
        }
        double subtotal = s.subtotal();
        double total = s.total();
        return new SaleView(s.getId(), s.getNumber(), s.getDate(), s.getCustomer(), items, Num.money(subtotal),
                s.getDiscount(), Num.money(total), Num.money(cost), Num.money(total - cost), s.getPayment(), s.getNote(),
                s.getItems().stream().mapToInt(SaleItem::quantity).sum(), s.getOrderId(), s.getOrderNumber(),
                s.getDiscountPercent());
    }

    public static boolean inRange(LocalDate date, LocalDate from, LocalDate to) {
        return (from == null || !date.isBefore(from)) && (to == null || !date.isAfter(to));
    }
}
