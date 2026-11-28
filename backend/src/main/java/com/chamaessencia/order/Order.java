package com.chamaessencia.order;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.Indexed;
import org.springframework.data.mongodb.core.mapping.Document;

import com.chamaessencia.common.Discount;

/** Pedido de um cliente. Em aberto reserva velas; ao ser Vendido gera um registro de venda. */
@Document("orders")
public class Order {

    /** Registro de cada acontecimento do pedido (rastreabilidade). */
    public record Event(OrderStatus status, Instant at, String by, String note) {
    }

    @Id
    private String id;
    private long number;
    /** Quando pediu. */
    private LocalDate orderDate;
    /** Quem pediu. */
    private String customer;
    /** WhatsApp ou Instagram. */
    private ContactChannel contactChannel;
    /** Número do WhatsApp ou @ do Instagram (opcional). */
    private String contact;
    /** Data de entrega combinada com o cliente. */
    private LocalDate dueDate;
    /** Data em que a entrega realmente aconteceu. */
    private LocalDate deliveredDate;
    /** Desconto sobre o total do pedido (o preço das velas não muda); segue para a venda. */
    private Discount.Type discountType;
    private double discountValue;
    private String note;
    @Indexed
    private OrderStatus status = OrderStatus.ABERTO;
    private List<OrderLine> lines = new ArrayList<>();
    private List<Event> history = new ArrayList<>();
    private String saleId;
    private Long saleNumber;
    /** true = a venda gerada foi estornada. */
    private boolean saleReversed;
    private String cancelReason;
    /** Número do pedido que foi duplicado para criar este. */
    private Long duplicatedFrom;
    /** Aumenta a cada alteração; evita que uma tela desatualizada sobrescreva outra. */
    private long version;
    private Instant createdAt = Instant.now();
    private Instant updatedAt = Instant.now();

    public double subtotal() {
        return lines.stream().mapToDouble(OrderLine::total).sum();
    }

    /** Desconto em reais, calculado sobre o subtotal atual. */
    public double discountAmount() {
        return Discount.amount(discountType, discountValue, subtotal());
    }

    public int candles() {
        return lines.stream().mapToInt(OrderLine::getQuantity).sum();
    }

    public int unpricedCandles() {
        return lines.stream().filter(l -> !l.priced()).mapToInt(OrderLine::getQuantity).sum();
    }

    /** Atrasado: passou da data combinada e ainda não foi entregue. */
    public boolean isLate(LocalDate today) {
        return status != OrderStatus.CANCELADO && dueDate != null && deliveredDate == null && today.isAfter(dueDate);
    }

    public void addEvent(String by, String text) {
        history.add(new Event(status, Instant.now(), by, text));
    }

    public void touch() {
        version++;
        updatedAt = Instant.now();
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public long getNumber() { return number; }
    public void setNumber(long number) { this.number = number; }
    public LocalDate getOrderDate() { return orderDate; }
    public void setOrderDate(LocalDate orderDate) { this.orderDate = orderDate; }
    public String getCustomer() { return customer; }
    public void setCustomer(String customer) { this.customer = customer; }
    public ContactChannel getContactChannel() { return contactChannel; }
    public void setContactChannel(ContactChannel contactChannel) { this.contactChannel = contactChannel; }
    public String getContact() { return contact; }
    public void setContact(String contact) { this.contact = contact; }
    public LocalDate getDueDate() { return dueDate; }
    public void setDueDate(LocalDate dueDate) { this.dueDate = dueDate; }
    public LocalDate getDeliveredDate() { return deliveredDate; }
    public void setDeliveredDate(LocalDate deliveredDate) { this.deliveredDate = deliveredDate; }
    public Discount.Type getDiscountType() { return discountType; }
    public void setDiscountType(Discount.Type discountType) { this.discountType = discountType; }
    public double getDiscountValue() { return discountValue; }
    public void setDiscountValue(double discountValue) { this.discountValue = discountValue; }
    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
    public OrderStatus getStatus() { return status; }
    public void setStatus(OrderStatus status) { this.status = status; }
    public List<OrderLine> getLines() { return lines; }
    public void setLines(List<OrderLine> lines) { this.lines = lines; }
    public List<Event> getHistory() { return history; }
    public String getSaleId() { return saleId; }
    public void setSaleId(String saleId) { this.saleId = saleId; }
    public Long getSaleNumber() { return saleNumber; }
    public void setSaleNumber(Long saleNumber) { this.saleNumber = saleNumber; }
    public boolean isSaleReversed() { return saleReversed; }
    public void setSaleReversed(boolean saleReversed) { this.saleReversed = saleReversed; }
    public String getCancelReason() { return cancelReason; }
    public void setCancelReason(String cancelReason) { this.cancelReason = cancelReason; }
    public Long getDuplicatedFrom() { return duplicatedFrom; }
    public void setDuplicatedFrom(Long duplicatedFrom) { this.duplicatedFrom = duplicatedFrom; }
    public long getVersion() { return version; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}
