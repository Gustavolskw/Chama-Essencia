package com.chamaessencia.candle;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.chamaessencia.common.ApiException;
import com.chamaessencia.order.Order;
import com.chamaessencia.order.OrderLine;
import com.chamaessencia.order.OrderRepository;
import com.chamaessencia.sale.Sale;
import com.chamaessencia.sale.SaleItem;
import com.chamaessencia.sale.SaleRepository;

/**
 * Operações sobre as velas prontas. Quem chama já está dentro da {@code InventoryLock} e já validou a
 * disponibilidade; aqui as velas específicas são escolhidas e marcadas.
 *
 * <p>A escolha se baseia no que as vendas e os pedidos em aberto realmente citam, e não no status gravado na
 * vela: assim, mesmo que uma gravação tenha sido interrompida no meio, uma vela nunca é entregue duas vezes.
 */
@Service
public class CandleService {

    private static final Comparator<Candle> BY_SEQ = Comparator.comparingInt(Candle::getSeq);

    private final CandleRepository candles;
    private final OrderRepository orders;
    private final SaleRepository sales;

    public CandleService(CandleRepository candles, OrderRepository orders, SaleRepository sales) {
        this.candles = candles;
        this.orders = orders;
        this.sales = sales;
    }

    /** Códigos do pacote já comprometidos por outras vendas e outros pedidos em aberto. */
    private Set<String> claimed(String batchId, String exceptOrderId, String exceptSaleId) {
        Set<String> codes = new HashSet<>();
        for (Sale sale : sales.findByItemsBatchId(batchId)) {
            if (sale.getId().equals(exceptSaleId) || (exceptOrderId != null && exceptOrderId.equals(sale.getOrderId()))) {
                continue;
            }
            for (SaleItem item : sale.getItems()) {
                if (batchId.equals(item.batchId())) {
                    codes.addAll(item.candleCodes());
                }
            }
        }
        for (Order order : orders.findOpen()) {
            if (order.getId().equals(exceptOrderId)) {
                continue;
            }
            for (OrderLine line : order.getLines()) {
                if (batchId.equals(line.getBatchId())) {
                    codes.addAll(line.getCandleCodes());
                }
            }
        }
        return codes;
    }

    public List<Candle> ofBatch(String batchId) {
        return candles.findByBatchId(batchId).stream().sorted(BY_SEQ).toList();
    }

    public List<Candle> all() {
        return candles.findAll();
    }

    public void deleteBatch(String batchId) {
        candles.deleteByBatchId(batchId);
    }

    /** Cria as velas de um pacote concluído (numeradas de 1 a {@code count}), com o valor de venda do pacote. */
    public void create(String batchId, long batchNumber, String batchName, int count, double unitPrice) {
        List<Candle> created = new ArrayList<>();
        for (int seq = 1; seq <= count; seq++) {
            Candle c = new Candle();
            c.setBatchId(batchId);
            c.setBatchNumber(batchNumber);
            c.setBatchName(batchName);
            c.setSeq(seq);
            c.setUnitPrice(unitPrice);
            created.add(c);
        }
        candles.saveAll(created);
    }

    /** Quanto reservar de um pacote para uma linha do pedido; {@code preferred} mantém as velas já escolhidas. */
    public record Demand(String batchId, int quantity, List<String> preferred) {
    }

    /**
     * Troca as reservas do pedido: libera as atuais e reserva o que foi pedido, mantendo sempre que possível as
     * mesmas velas de antes. Devolve os códigos reservados na mesma ordem das demandas.
     */
    public List<List<String>> replaceReservations(String orderId, List<Demand> demands) {
        releaseOrder(orderId);
        List<Set<String>> picked = new ArrayList<>();
        Set<String> taken = new HashSet<>();
        for (String batchId : demands.stream().map(Demand::batchId).distinct().toList()) {
            taken.addAll(claimed(batchId, orderId, null));
        }
        // 1ª passada: as velas que cada linha já tinha (para a numeração não mudar à toa).
        for (Demand d : demands) {
            Set<String> mine = new LinkedHashSet<>();
            ofBatch(d.batchId()).stream()
                    .filter(c -> d.preferred().contains(c.code()) && !taken.contains(c.code()))
                    .limit(d.quantity())
                    .forEach(c -> mine.add(c.code()));
            taken.addAll(mine);
            picked.add(mine);
        }
        // 2ª passada: completa com as disponíveis de menor número.
        for (int i = 0; i < demands.size(); i++) {
            Demand d = demands.get(i);
            Set<String> mine = picked.get(i);
            for (Candle c : ofBatch(d.batchId())) {
                if (mine.size() >= d.quantity()) {
                    break;
                }
                if (!taken.contains(c.code())) {
                    mine.add(c.code());
                    taken.add(c.code());
                }
            }
            if (mine.size() < d.quantity()) {
                throw conflict();
            }
        }
        List<List<String>> result = new ArrayList<>();
        for (int i = 0; i < demands.size(); i++) {
            Set<String> mine = picked.get(i);
            List<Candle> chosen = ofBatch(demands.get(i).batchId()).stream()
                    .filter(c -> mine.contains(c.code()))
                    .toList();
            chosen.forEach(c -> {
                c.setStatus(Candle.Status.RESERVADA);
                c.setOrderId(orderId);
            });
            candles.saveAll(chosen);
            result.add(chosen.stream().map(Candle::code).toList());
        }
        return result;
    }

    /** Devolve ao disponível tudo que o pedido reservou. */
    public void releaseOrder(String orderId) {
        List<Candle> reserved = candles.findByOrderId(orderId).stream()
                .filter(c -> c.getStatus() == Candle.Status.RESERVADA)
                .toList();
        reserved.forEach(CandleService::makeAvailable);
        candles.saveAll(reserved);
    }

    /** Venda direta: marca {@code quantity} velas disponíveis do pacote como vendidas. */
    public List<String> sell(String batchId, int quantity, String saleId, double soldPrice, Collection<String> preferred) {
        Comparator<Candle> preferredFirst = Comparator.comparingInt(c -> preferred.contains(c.code()) ? 0 : 1);
        Set<String> taken = claimed(batchId, null, saleId);
        List<Candle> chosen = ofBatch(batchId).stream()
                .filter(c -> !taken.contains(c.code()))
                // Já escolhidas por outro item desta mesma venda.
                .filter(c -> !(c.getStatus() == Candle.Status.VENDIDA && saleId.equals(c.getSaleId())))
                .sorted(preferredFirst.thenComparing(BY_SEQ))
                .limit(quantity)
                .sorted(BY_SEQ)
                .toList();
        if (chosen.size() < quantity) {
            throw conflict();
        }
        chosen.forEach(c -> markSold(c, saleId, null, soldPrice));
        candles.saveAll(chosen);
        return chosen.stream().map(Candle::code).toList();
    }

    /** Venda de um pedido: as velas reservadas (informadas por código) passam a vendidas. */
    public void sellReserved(String batchId, List<String> codes, String orderId, String saleId, double soldPrice) {
        List<Candle> chosen = ofBatch(batchId).stream()
                .filter(c -> codes.contains(c.code()))
                .toList();
        Set<String> taken = claimed(batchId, orderId, saleId);
        boolean allMine = chosen.size() == codes.size() && chosen.stream().noneMatch(c -> taken.contains(c.code()));
        if (!allMine) {
            throw conflict();
        }
        chosen.forEach(c -> markSold(c, saleId, orderId, soldPrice));
        candles.saveAll(chosen);
    }

    /** Remoção ou estorno de uma venda: as velas voltam a ficar disponíveis. */
    public void releaseSale(String saleId) {
        List<Candle> sold = candles.findBySaleId(saleId);
        sold.forEach(CandleService::makeAvailable);
        candles.saveAll(sold);
    }

    /** Situação que cada vela deveria ter, segundo as vendas e os pedidos em aberto. */
    public record Expected(Candle.Status status, String orderId, String saleId, Double soldPrice) {
    }

    /** Corrige o status das velas do pacote a partir da verdade (vendas e pedidos). Devolve quantas mudaram. */
    public int reconcile(String batchId, Map<String, Expected> byCode) {
        List<Candle> changed = new ArrayList<>();
        for (Candle c : ofBatch(batchId)) {
            Expected e = byCode.getOrDefault(c.code(), new Expected(Candle.Status.DISPONIVEL, null, null, null));
            if (c.getStatus() != e.status() || !Objects.equals(c.getOrderId(), e.orderId())
                    || !Objects.equals(c.getSaleId(), e.saleId()) || !Objects.equals(c.getSoldPrice(), e.soldPrice())) {
                c.setStatus(e.status());
                c.setOrderId(e.orderId());
                c.setSaleId(e.saleId());
                c.setSoldPrice(e.soldPrice());
                changed.add(c);
            }
        }
        candles.saveAll(changed);
        return changed.size();
    }

    private static void makeAvailable(Candle c) {
        c.setStatus(Candle.Status.DISPONIVEL);
        c.setOrderId(null);
        c.setSaleId(null);
        c.setSoldPrice(null);
    }

    private static void markSold(Candle c, String saleId, String orderId, double price) {
        c.setStatus(Candle.Status.VENDIDA);
        c.setSaleId(saleId);
        c.setOrderId(orderId);
        c.setSoldPrice(price);
    }

    private static ApiException conflict() {
        return new ApiException(HttpStatus.CONFLICT, "As velas disponíveis mudaram. Atualize a tela e tente novamente.");
    }
}
