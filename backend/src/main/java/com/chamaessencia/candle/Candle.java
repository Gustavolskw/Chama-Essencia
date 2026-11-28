package com.chamaessencia.candle;

import java.time.Instant;

import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.CompoundIndex;
import org.springframework.data.mongodb.core.index.Indexed;
import org.springframework.data.mongodb.core.mapping.Document;

/** Uma vela pronta (estoque de produtos feitos). Criada quando o pacote de produção fica Pronto. */
@Document("candles")
@CompoundIndex(name = "batch_seq", def = "{'batchId': 1, 'seq': 1}", unique = true)
public class Candle {

    public enum Status { DISPONIVEL, RESERVADA, VENDIDA }

    @Id
    private String id;
    private String batchId;
    private long batchNumber;
    private String batchName;
    /** Número da vela dentro do pacote (1, 2, 3...). */
    private int seq;
    private Status status = Status.DISPONIVEL;
    /** Valor de venda definido no pacote. */
    private double unitPrice;
    /** Valor pelo qual foi vendida (só quando VENDIDA). */
    private Double soldPrice;
    /** Pedido que reservou (ou pelo qual foi vendida). */
    @Indexed
    private String orderId;
    @Indexed
    private String saleId;
    private Instant createdAt = Instant.now();

    /** Código que identifica a vela: nº do pacote + nº da vela, ex.: "5-01". */
    public String code() {
        return code(batchNumber, seq);
    }

    public static String code(long batchNumber, int seq) {
        return batchNumber + "-" + (seq < 10 ? "0" + seq : String.valueOf(seq));
    }

    public String getId() { return id; }
    public String getBatchId() { return batchId; }
    public void setBatchId(String batchId) { this.batchId = batchId; }
    public long getBatchNumber() { return batchNumber; }
    public void setBatchNumber(long batchNumber) { this.batchNumber = batchNumber; }
    public String getBatchName() { return batchName; }
    public void setBatchName(String batchName) { this.batchName = batchName; }
    public int getSeq() { return seq; }
    public void setSeq(int seq) { this.seq = seq; }
    public Status getStatus() { return status; }
    public void setStatus(Status status) { this.status = status; }
    public double getUnitPrice() { return unitPrice; }
    public void setUnitPrice(double unitPrice) { this.unitPrice = unitPrice; }
    public Double getSoldPrice() { return soldPrice; }
    public void setSoldPrice(Double soldPrice) { this.soldPrice = soldPrice; }
    public String getOrderId() { return orderId; }
    public void setOrderId(String orderId) { this.orderId = orderId; }
    public String getSaleId() { return saleId; }
    public void setSaleId(String saleId) { this.saleId = saleId; }
    public Instant getCreatedAt() { return createdAt; }
}
