package com.chamaessencia.order;

import java.util.ArrayList;
import java.util.List;

/**
 * Item do pedido. Passa por: sem pacote (só o nome digitado) → ligado a um pacote em produção → velas
 * prontas reservadas. O preço só existe quando as velas estão prontas e é sempre o do pacote.
 */
public class OrderLine {

    private String lineId;
    /** O que o cliente pediu. */
    private String productName;
    /** Aroma, tamanho, personalização... */
    private String note;
    private int quantity;
    /** Pacote de produção de onde saem as velas (null = ainda a produzir). */
    private String batchId;
    private Long batchNumber;
    private String batchName;
    /** Valor de venda por vela definido no pacote concluído. Não é editável: descontos são do pedido. */
    private Double unitPrice;
    /** Códigos das velas prontas deste item (ex.: "5-01"). */
    private List<String> candleCodes = new ArrayList<>();

    public boolean priced() {
        return unitPrice != null;
    }

    public double total() {
        return unitPrice == null ? 0 : unitPrice * quantity;
    }

    /** O item volta a ficar "a produzir": sem pacote, sem preço e sem velas. */
    public void unlink() {
        batchId = null;
        batchNumber = null;
        batchName = null;
        unitPrice = null;
        candleCodes = new ArrayList<>();
    }

    public String getLineId() { return lineId; }
    public void setLineId(String lineId) { this.lineId = lineId; }
    public String getProductName() { return productName; }
    public void setProductName(String productName) { this.productName = productName; }
    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
    public int getQuantity() { return quantity; }
    public void setQuantity(int quantity) { this.quantity = quantity; }
    public String getBatchId() { return batchId; }
    public void setBatchId(String batchId) { this.batchId = batchId; }
    public Long getBatchNumber() { return batchNumber; }
    public void setBatchNumber(Long batchNumber) { this.batchNumber = batchNumber; }
    public String getBatchName() { return batchName; }
    public void setBatchName(String batchName) { this.batchName = batchName; }
    public Double getUnitPrice() { return unitPrice; }
    public void setUnitPrice(Double unitPrice) { this.unitPrice = unitPrice; }
    public List<String> getCandleCodes() { return candleCodes == null ? List.of() : candleCodes; }
    public void setCandleCodes(List<String> candleCodes) { this.candleCodes = new ArrayList<>(candleCodes); }
}
