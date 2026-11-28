package com.chamaessencia.order;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.stream.Collectors;

import org.bson.types.ObjectId;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.chamaessencia.common.ApiException;
import com.chamaessencia.common.CurrentUser;
import com.chamaessencia.common.Dates;
import com.chamaessencia.common.Discount;
import com.chamaessencia.common.InventoryLock;
import com.chamaessencia.common.Num;
import com.chamaessencia.common.SequenceService;
import com.chamaessencia.order.OrderDtos.CancelRequest;
import com.chamaessencia.order.OrderDtos.DeliveryRequest;
import com.chamaessencia.order.OrderDtos.LineRequest;
import com.chamaessencia.order.OrderDtos.LineView;
import com.chamaessencia.order.OrderDtos.OrderRequest;
import com.chamaessencia.order.OrderDtos.OrderView;
import com.chamaessencia.order.OrderDtos.ProduceRequest;
import com.chamaessencia.order.OrderDtos.ProduceResponse;
import com.chamaessencia.order.OrderDtos.ReverseRequest;
import com.chamaessencia.order.OrderDtos.SellRequest;
import com.chamaessencia.order.OrderDtos.Situation;
import com.chamaessencia.order.OrderDtos.StatusRequest;
import com.chamaessencia.production.BatchDtos.BatchView;
import com.chamaessencia.production.BatchService;
import com.chamaessencia.production.ProductionBatch;
import com.chamaessencia.sale.Sale;
import com.chamaessencia.sale.SaleRepository;
import com.chamaessencia.sale.SaleService;
import com.chamaessencia.user.User;
import com.chamaessencia.user.UserRepository;

/**
 * Pedidos. Em aberto, um pedido pode ser alterado e reserva velas (de pacotes prontos ou em produção).
 * Marcado como Vendido, gera o registro de venda e não pode mais ser alterado — a única exceção é informar,
 * uma única vez, a data de entrega que tenha ficado em branco. Erros são desfeitos pelo estorno.
 */
@Service
public class OrderService {

    private final OrderRepository orders;
    private final OrderReservations reservations;
    private final BatchService batches;
    private final SaleService saleService;
    private final SaleRepository sales;
    private final SequenceService sequences;
    private final UserRepository users;
    private final InventoryLock lock;

    public OrderService(OrderRepository orders, OrderReservations reservations, BatchService batches,
                        SaleService saleService, SaleRepository sales, SequenceService sequences,
                        UserRepository users, InventoryLock lock) {
        this.orders = orders;
        this.reservations = reservations;
        this.batches = batches;
        this.saleService = saleService;
        this.sales = sales;
        this.sequences = sequences;
        this.users = users;
        this.lock = lock;
    }

    // ------------------------------------------------------------------ consultas

    public List<OrderView> list() {
        Map<String, BatchView> byId = batches.viewsById();
        return orders.findAll().stream()
                .sorted(Comparator.comparing(Order::getOrderDate).thenComparingLong(Order::getNumber).reversed())
                .map(o -> view(o, byId))
                .toList();
    }

    public OrderView get(String id) {
        return view(order(id), batches.viewsById());
    }

    private Order order(String id) {
        return orders.findById(id).orElseThrow(() -> ApiException.notFound("Pedido não encontrado."));
    }

    // ------------------------------------------------------------------ criação e alteração

    public OrderView create(OrderRequest req) {
        String by = currentUser();
        return lock.run(() -> {
            Map<String, BatchView> byId = batches.viewsById();
            Order order = new Order();
            order.setId(new ObjectId().toHexString());
            apply(order, req, byId);
            order.setDuplicatedFrom(req.duplicatedFrom());
            order.setNumber(sequences.next("order"));
            order.addEvent(by, req.duplicatedFrom() == null
                    ? "Pedido registrado"
                    : "Pedido registrado (cópia do pedido nº " + req.duplicatedFrom() + ")");
            save(order, byId);
            return get(order.getId());
        });
    }

    public OrderView update(String id, OrderRequest req) {
        String by = currentUser();
        return lock.run(() -> {
            Order order = loadForChange(id, req.version());
            requireOpen(order);
            Map<String, BatchView> byId = batches.viewsById();
            apply(order, req, byId);
            if (order.getStatus() == OrderStatus.PRONTO) {
                List<String> problems = blockers(order, byId, false);
                if (!problems.isEmpty()) {
                    throw ApiException.badRequest("O pedido está Pronto e a alteração deixaria: "
                            + String.join("; ", problems) + ". Volte o status para Aberto ou Em produção antes.");
                }
            }
            order.addEvent(by, "Pedido alterado");
            order.touch();
            save(order, byId);
            return get(id);
        });
    }

    /** Aplica as reservas e grava; se a gravação falhar, as velas são liberadas na conferência do start. */
    private void save(Order order, Map<String, BatchView> byId) {
        reservations.apply(order, readyIn(byId));
        orders.save(order);
    }

    private void apply(Order order, OrderRequest req, Map<String, BatchView> byId) {
        LocalDate today = Dates.today();
        if (req.orderDate().isAfter(today)) {
            throw ApiException.badRequest("A data do pedido não pode ser futura.");
        }
        if (req.dueDate() != null && req.dueDate().isBefore(req.orderDate())) {
            throw ApiException.badRequest("A entrega combinada não pode ser antes da data do pedido.");
        }
        validateDelivery(req.deliveredDate(), req.orderDate());
        String contactProblem = OrderRules.contactProblem(req.contactChannel(), req.contact());
        if (contactProblem != null) {
            throw ApiException.badRequest(contactProblem);
        }
        Discount.validate(req.discountType(), req.discountValue());
        String customer = req.customer().trim().replaceAll("\\s+", " ");

        Map<String, OrderLine> previous = order.getLines().stream()
                .collect(Collectors.toMap(OrderLine::getLineId, l -> l));
        // O que este pedido já reserva volta a contar como disponível para ele mesmo.
        Map<String, Integer> own = new HashMap<>();
        order.getLines().stream().filter(l -> l.getBatchId() != null)
                .forEach(l -> own.merge(l.getBatchId(), l.getQuantity(), Integer::sum));

        Set<String> seenIds = new HashSet<>();
        Map<String, Integer> requested = new HashMap<>();
        List<OrderLine> lines = new ArrayList<>();
        for (LineRequest r : req.lines()) {
            OrderLine old = r.lineId() == null ? null : previous.get(r.lineId());
            if (r.lineId() != null && !r.lineId().isBlank() && old == null) {
                throw ApiException.badRequest("Um item do pedido não existe mais. Recarregue o pedido.");
            }
            if (old != null && !seenIds.add(old.getLineId())) {
                throw ApiException.badRequest("O mesmo item foi enviado duas vezes.");
            }
            OrderLine line = new OrderLine();
            line.setLineId(old != null ? old.getLineId() : UUID.randomUUID().toString());
            line.setQuantity(r.quantity());
            line.setNote(blankToNull(r.note()));

            BatchView batch = null;
            if (r.batchId() != null && !r.batchId().isBlank()) {
                batch = byId.get(r.batchId());
                if (batch == null) {
                    throw ApiException.badRequest("O pacote de produção escolhido não existe mais.");
                }
                if (batch.status() == ProductionBatch.Status.PERDA_TOTAL) {
                    throw ApiException.badRequest("O pacote nº " + batch.number() + " teve perda total e não tem velas.");
                }
                int total = requested.merge(batch.id(), r.quantity(), Integer::sum);
                int free = batch.available() + own.getOrDefault(batch.id(), 0);
                if (total > free) {
                    throw ApiException.badRequest("O pacote nº " + batch.number() + " (" + batch.name() + ") tem só "
                            + Math.max(0, free) + " vela(s) livre(s) para este pedido.");
                }
                line.setBatchId(batch.id());
                line.setBatchNumber(batch.number());
                line.setBatchName(batch.name());
            }

            String name = blankToNull(r.productName());
            if (name == null) {
                if (batch == null) {
                    throw ApiException.badRequest("Informe o nome da vela em todos os itens sem pacote.");
                }
                name = batch.name();
            }
            line.setProductName(name);

            if (batch != null && batch.status() == ProductionBatch.Status.PRONTO) {
                // O valor da vela é sempre o definido no pacote concluído.
                line.setUnitPrice(batch.salePrice());
                boolean sameBatch = old != null && batch.id().equals(old.getBatchId());
                line.setCandleCodes(sameBatch ? old.getCandleCodes() : List.of());
            }
            lines.add(line);
        }

        double discountValue = Num.money(req.discountValue());
        boolean allPriced = lines.stream().allMatch(OrderLine::priced);
        double subtotal = lines.stream().mapToDouble(OrderLine::total).sum();
        if (req.discountType() == Discount.Type.AMOUNT && allPriced && discountValue > subtotal + Num.EPS) {
            throw ApiException.badRequest("O desconto não pode ser maior que o valor dos itens.");
        }

        order.setOrderDate(req.orderDate());
        order.setCustomer(customer);
        order.setContactChannel(req.contactChannel());
        order.setContact(OrderRules.normalizeContact(req.contactChannel(), req.contact()));
        order.setDueDate(req.dueDate());
        order.setDeliveredDate(req.deliveredDate());
        order.setDiscountType(discountValue > 0 ? req.discountType() : null);
        order.setDiscountValue(discountValue);
        order.setNote(blankToNull(req.note()));
        order.setLines(lines);
    }

    // ------------------------------------------------------------------ status

    /** Muda entre Aberto, Em produção e Pronto. Cancelar e vender têm ações próprias. */
    public OrderView changeStatus(String id, StatusRequest req) {
        String by = currentUser();
        return lock.run(() -> {
            Order order = loadForChange(id, req.version());
            requireOpen(order);
            OrderStatus target = req.status();
            if (!target.isOpen() || !order.getStatus().next().contains(target)) {
                throw ApiException.badRequest("Não é possível mudar de " + order.getStatus().label() + " para "
                        + target.label() + " por aqui.");
            }
            if (target == OrderStatus.PRONTO) {
                requireReady(order, batches.viewsById(), "marcar como Pronto");
            }
            String from = order.getStatus().label();
            order.setStatus(target);
            order.addEvent(by, "Status: " + from + " → " + target.label());
            order.touch();
            orders.save(order);
            return get(id);
        });
    }

    public OrderView cancel(String id, CancelRequest req) {
        String by = currentUser();
        return lock.run(() -> {
            Order order = loadForChange(id, req.version());
            requireOpen(order);
            reservations.release(order);
            order.setStatus(OrderStatus.CANCELADO);
            order.setCancelReason(blankToNull(req.reason()));
            order.addEvent(by, "Pedido cancelado; velas liberadas"
                    + (order.getCancelReason() == null ? "" : ". Motivo: " + order.getCancelReason()));
            order.touch();
            orders.save(order);
            return get(id);
        });
    }

    /** Vendido: cria o registro de venda ligado ao pedido e trava o pedido. */
    public OrderView sell(String id, SellRequest req) {
        String by = currentUser();
        return lock.run(() -> {
            Order order = loadForChange(id, req.version());
            if (order.getStatus() != OrderStatus.PRONTO) {
                throw ApiException.badRequest("Só pedidos Prontos podem ser marcados como Vendidos (este está "
                        + order.getStatus().label() + ").");
            }
            Map<String, BatchView> byId = batches.viewsById();
            requireReady(order, byId, "vender");
            if (req.saleDate().isBefore(order.getOrderDate())) {
                throw ApiException.badRequest("A data da venda não pode ser antes da data do pedido.");
            }
            if (req.saleDate().isAfter(Dates.today())) {
                throw ApiException.badRequest("A data da venda não pode ser futura.");
            }
            if (req.deliveredDate() != null) {
                validateDelivery(req.deliveredDate(), order.getOrderDate());
                order.setDeliveredDate(req.deliveredDate());
            }
            Sale sale = saleService.createForOrder(order, req.saleDate(), req.payment());
            markSold(order, sale, by);
            orders.save(order);
            return get(id);
        });
    }

    /** Estorno: remove a venda, devolve as velas e cancela o pedido sem alterar os dados dele. */
    public OrderView reverse(String id, ReverseRequest req) {
        String by = currentUser();
        return lock.run(() -> {
            Order order = loadForChange(id, req.version());
            if (order.getStatus() != OrderStatus.VENDIDO) {
                throw ApiException.badRequest("Só é possível estornar pedidos Vendidos.");
            }
            saleService.removeForOrder(id);
            String reason = blankToNull(req.reason());
            order.setStatus(OrderStatus.CANCELADO);
            order.setSaleId(null);
            order.setSaleReversed(true);
            order.setCancelReason("Venda nº " + order.getSaleNumber() + " estornada"
                    + (reason == null ? "" : ": " + reason));
            order.addEvent(by, order.getCancelReason() + "; velas devolvidas ao estoque");
            order.touch();
            orders.save(order);
            return get(id);
        });
    }

    /** Única alteração permitida depois de Vendido: informar a entrega que ficou em branco, uma única vez. */
    public OrderView setDeliveredDate(String id, DeliveryRequest req) {
        String by = currentUser();
        return lock.run(() -> {
            Order order = loadForChange(id, req.version());
            if (order.getStatus() != OrderStatus.VENDIDO) {
                throw ApiException.badRequest("Use este campo apenas em pedidos Vendidos; nos pedidos em aberto, "
                        + "edite o pedido.");
            }
            if (order.getDeliveredDate() != null) {
                throw ApiException.badRequest("A data de entrega já foi informada e não pode ser alterada.");
            }
            validateDelivery(req.deliveredDate(), order.getOrderDate());
            order.setDeliveredDate(req.deliveredDate());
            order.addEvent(by, "Data de entrega informada: "
                    + req.deliveredDate().format(java.time.format.DateTimeFormatter.ofPattern("dd/MM/yyyy")));
            order.touch();
            orders.save(order);
            return get(id);
        });
    }

    /** Cria um pacote de produção para um item sem pacote e liga o item a ele (divide se o pacote for menor). */
    public ProduceResponse produce(String id, ProduceRequest req) {
        String by = currentUser();
        return lock.run(() -> {
            Order order = loadForChange(id, req.version());
            requireOpen(order);
            OrderLine line = order.getLines().stream()
                    .filter(l -> l.getLineId().equals(req.lineId()))
                    .findFirst()
                    .orElseThrow(() -> ApiException.badRequest("Item não encontrado no pedido."));
            if (line.getBatchId() != null) {
                throw ApiException.badRequest("Este item já está ligado a um pacote.");
            }
            BatchView created = batches.create(req.batch());
            int linked = Math.min(line.getQuantity(), created.quantity());
            if (linked < line.getQuantity()) {
                OrderLine rest = new OrderLine();
                rest.setLineId(UUID.randomUUID().toString());
                rest.setProductName(line.getProductName());
                rest.setNote(line.getNote());
                rest.setQuantity(line.getQuantity() - linked);
                order.getLines().add(order.getLines().indexOf(line) + 1, rest);
                line.setQuantity(linked);
            }
            line.setBatchId(created.id());
            line.setBatchNumber(created.number());
            line.setBatchName(created.name());
            order.addEvent(by, "Pacote nº " + created.number() + " criado para " + linked + " vela(s) de \""
                    + line.getProductName() + "\"");
            order.touch();
            orders.save(order);
            return new ProduceResponse(get(id), created.id(), created.number());
        });
    }

    // ------------------------------------------------------------------ apoio

    private Order loadForChange(String id, Long version) {
        Order order = order(id);
        // Recupera uma venda que tenha sido gravada sem o pedido ter sido atualizado (queda no meio).
        if (order.getStatus().isOpen()) {
            Sale orphan = sales.findByOrderId(id).orElse(null);
            if (orphan != null) {
                markSold(order, orphan, "sistema");
                orders.save(order);
            }
        }
        if (version == null || version != order.getVersion()) {
            throw new ApiException(HttpStatus.CONFLICT,
                    "O pedido foi alterado depois que você o abriu. Recarregue e tente novamente.");
        }
        return order;
    }

    private static void markSold(Order order, Sale sale, String by) {
        order.setStatus(OrderStatus.VENDIDO);
        order.setSaleId(sale.getId());
        order.setSaleNumber(sale.getNumber());
        order.addEvent(by, "Vendido: venda nº " + sale.getNumber() + " registrada");
        order.touch();
    }

    private static void requireOpen(Order order) {
        if (!order.getStatus().isOpen()) {
            throw ApiException.badRequest("Pedido " + order.getStatus().label() + " não pode ser alterado.");
        }
    }

    private static Predicate<String> readyIn(Map<String, BatchView> byId) {
        return id -> {
            BatchView b = byId.get(id);
            return b != null && b.status() == ProductionBatch.Status.PRONTO;
        };
    }

    /** Impedimentos para Pronto. {@code requireCandles=false} é usado antes de as velas serem reservadas. */
    private static List<String> blockers(Order order, Map<String, BatchView> byId, boolean requireCandles) {
        if (requireCandles) {
            return OrderRules.readyBlockers(order, readyIn(byId));
        }
        return OrderRules.pendingBlockers(order, readyIn(byId));
    }

    private static void requireReady(Order order, Map<String, BatchView> byId, String action) {
        List<String> problems = blockers(order, byId, true);
        if (!problems.isEmpty()) {
            throw ApiException.badRequest("Não é possível " + action + ": " + String.join("; ", problems) + ".");
        }
    }

    private static void validateDelivery(LocalDate delivered, LocalDate orderDate) {
        if (delivered == null) {
            return;
        }
        if (delivered.isBefore(orderDate)) {
            throw ApiException.badRequest("A entrega não pode ser antes da data do pedido.");
        }
        if (delivered.isAfter(Dates.today())) {
            throw ApiException.badRequest("A data de entrega real não pode ser futura.");
        }
    }

    private String currentUser() {
        return users.findById(CurrentUser.id()).map(User::getUsername).orElse("usuário");
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    // ------------------------------------------------------------------ visão

    private static OrderView view(Order o, Map<String, BatchView> byId) {
        boolean open = o.getStatus().isOpen();
        List<LineView> lines = new ArrayList<>();
        for (OrderLine l : o.getLines()) {
            BatchView b = l.getBatchId() == null ? null : byId.get(l.getBatchId());
            Situation situation;
            if (o.getStatus() == OrderStatus.VENDIDO) {
                situation = Situation.VENDIDA;
            } else if (o.getStatus() == OrderStatus.CANCELADO) {
                situation = Situation.CANCELADA;
            } else if (l.getBatchId() == null) {
                situation = Situation.A_PRODUZIR;
            } else if (b == null || b.status() != ProductionBatch.Status.PRONTO) {
                situation = Situation.EM_PRODUCAO;
            } else {
                situation = Situation.RESERVADA;
            }
            lines.add(new LineView(l.getLineId(), l.getProductName(), l.getNote(), l.getQuantity(), l.getBatchId(),
                    l.getBatchNumber(), b != null ? b.name() : l.getBatchName(), situation, l.getUnitPrice(),
                    Num.money(l.total()), l.getCandleCodes()));
        }
        double subtotal = o.subtotal();
        double discount = o.discountAmount();
        LocalDate today = Dates.today();
        boolean deliveredLate = o.getDueDate() != null && o.getDeliveredDate() != null
                && o.getDeliveredDate().isAfter(o.getDueDate());
        return new OrderView(o.getId(), o.getNumber(), o.getOrderDate(), o.getCustomer(), o.getContactChannel(),
                o.getContact(), o.getDueDate(), o.getDeliveredDate(), o.getDiscountType(), o.getDiscountValue(),
                Num.money(discount), o.getNote(), o.getStatus(), lines, o.getHistory(), o.candles(),
                o.unpricedCandles(), Num.money(subtotal), Num.money(Math.max(0, subtotal - discount)),
                open ? blockers(o, byId, true) : List.of(), o.getStatus().next(), o.isLate(today), deliveredLate,
                o.getSaleId(), o.getSaleNumber(), o.isSaleReversed(), o.getCancelReason(), o.getDuplicatedFrom(),
                o.getVersion());
    }
}
