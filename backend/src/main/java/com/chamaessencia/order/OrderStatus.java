package com.chamaessencia.order;

import java.util.List;

/**
 * Status do pedido: Aberto ⇄ Em produção ⇄ Pronto → Vendido (cria a venda e trava o pedido).
 * Os três primeiros podem ser Cancelados. Vendido só sai por estorno (vira Cancelado).
 */
public enum OrderStatus {
    ABERTO,
    EM_PRODUCAO,
    PRONTO,
    VENDIDO,
    CANCELADO;

    /** Pedido em aberto: pode ser alterado e mantém velas reservadas. */
    public boolean isOpen() {
        return this == ABERTO || this == EM_PRODUCAO || this == PRONTO;
    }

    /** Próximos status permitidos a partir deste. */
    public List<OrderStatus> next() {
        return switch (this) {
            case ABERTO -> List.of(EM_PRODUCAO, PRONTO, CANCELADO);
            case EM_PRODUCAO -> List.of(ABERTO, PRONTO, CANCELADO);
            case PRONTO -> List.of(ABERTO, EM_PRODUCAO, VENDIDO, CANCELADO);
            case VENDIDO, CANCELADO -> List.of();
        };
    }

    public String label() {
        return switch (this) {
            case ABERTO -> "Aberto";
            case EM_PRODUCAO -> "Em produção";
            case PRONTO -> "Pronto";
            case VENDIDO -> "Vendido";
            case CANCELADO -> "Cancelado";
        };
    }
}
