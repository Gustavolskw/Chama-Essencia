package com.chamaessencia.order;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Predicate;
import java.util.regex.Pattern;

import com.chamaessencia.common.Num;

/** Regras do pedido sem dependência de banco (testadas em OrderRulesTest). */
public final class OrderRules {

    private static final Pattern PHONE = Pattern.compile("^[0-9()+\\-\\s.]+$");
    private static final Pattern INSTAGRAM = Pattern.compile("^@?[A-Za-z0-9._]{1,30}$");

    private OrderRules() {
    }

    /**
     * O que impede o pedido de ficar Pronto (e, portanto, de ser Vendido). Lista vazia = pode.
     *
     * @param batchReady diz se o pacote (por id) está Pronto
     */
    public static List<String> readyBlockers(Order order, Predicate<String> batchReady) {
        return blockers(order, batchReady, true);
    }

    /** Igual a {@link #readyBlockers}, mas antes de as velas serem reservadas (ao salvar uma alteração). */
    public static List<String> pendingBlockers(Order order, Predicate<String> batchReady) {
        return blockers(order, batchReady, false);
    }

    private static List<String> blockers(Order order, Predicate<String> batchReady, boolean requireCandles) {
        List<String> problems = new ArrayList<>();
        int unlinked = 0;
        int producing = 0;
        int unpriced = 0;
        for (OrderLine l : order.getLines()) {
            if (l.getBatchId() == null) {
                unlinked += l.getQuantity();
            } else if (!batchReady.test(l.getBatchId())) {
                producing += l.getQuantity();
            } else if (!l.priced() || (requireCandles && l.getCandleCodes().size() != l.getQuantity())) {
                unpriced += l.getQuantity();
            }
        }
        if (unlinked > 0) {
            problems.add(unlinked + " vela(s) ainda sem pacote de produção");
        }
        if (producing > 0) {
            problems.add(producing + " vela(s) em pacote que ainda está em produção");
        }
        if (unpriced > 0) {
            problems.add(unpriced + " vela(s) sem preço ou sem vela reservada");
        }
        if (problems.isEmpty() && order.discountAmount() > order.subtotal() + Num.EPS) {
            problems.add("o desconto é maior que o valor dos itens");
        }
        return problems;
    }

    /**
     * O canal (WhatsApp ou Instagram) e o contato são opcionais; se o contato for informado, precisa do canal
     * e do formato correspondente. Devolve a mensagem do problema, ou null.
     */
    public static String contactProblem(ContactChannel channel, String contact) {
        if (contact == null || contact.isBlank()) {
            return null;
        }
        if (channel == null) {
            return "Escolha se o contato é WhatsApp ou Instagram.";
        }
        if (channel == ContactChannel.WHATSAPP && !validPhone(contact)) {
            return "WhatsApp inválido: use apenas números, espaços, ( ) + e -, com 8 a 15 dígitos.";
        }
        if (channel == ContactChannel.INSTAGRAM && !INSTAGRAM.matcher(contact.trim()).matches()) {
            return "Instagram inválido: informe o @ do perfil (letras, números, ponto e sublinhado, sem espaços).";
        }
        return null;
    }

    /** Padroniza o contato: o Instagram sempre com @. */
    public static String normalizeContact(ContactChannel channel, String contact) {
        if (contact == null || contact.isBlank()) {
            return null;
        }
        String value = contact.trim();
        return channel == ContactChannel.INSTAGRAM && !value.startsWith("@") ? "@" + value : value;
    }

    /** Número de WhatsApp: de 8 a 15 dígitos. */
    public static boolean validPhone(String phone) {
        if (phone == null || phone.isBlank()) {
            return true;
        }
        long digits = phone.chars().filter(Character::isDigit).count();
        return PHONE.matcher(phone.trim()).matches() && digits >= 8 && digits <= 15;
    }
}
