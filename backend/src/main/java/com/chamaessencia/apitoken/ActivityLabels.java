package com.chamaessencia.apitoken;

import java.util.List;
import java.util.regex.Pattern;

/** Traduz uma chamada de escrita para o texto mostrado em "Atividade recente". */
public final class ActivityLabels {

    private record Rule(String method, Pattern path, String label) {
    }

    private static Rule rule(String method, String path, String label) {
        return new Rule(method, Pattern.compile("^/api/" + path.replace("{id}", "[^/]+") + "$"), label);
    }

    private static final List<Rule> RULES = List.of(
            rule("POST", "materials", "Criou um insumo"),
            rule("PUT", "materials/{id}", "Alterou um insumo"),
            rule("DELETE", "materials/{id}", "Removeu um insumo"),
            rule("POST", "purchases", "Registrou uma compra"),
            rule("PUT", "purchases/{id}", "Alterou uma compra"),
            rule("DELETE", "purchases/{id}", "Removeu uma compra"),
            rule("POST", "batches", "Criou um pacote de produção"),
            rule("PUT", "batches/{id}", "Alterou um pacote de produção"),
            rule("POST", "batches/{id}/finish", "Concluiu um pacote de produção"),
            rule("DELETE", "batches/{id}", "Removeu um pacote de produção"),
            rule("POST", "orders", "Criou um pedido"),
            rule("PUT", "orders/{id}", "Alterou um pedido"),
            rule("POST", "orders/{id}/status", "Mudou o status de um pedido"),
            rule("POST", "orders/{id}/cancel", "Cancelou um pedido"),
            rule("POST", "orders/{id}/sell", "Marcou um pedido como vendido"),
            rule("POST", "orders/{id}/reverse", "Estornou a venda de um pedido"),
            rule("PUT", "orders/{id}/delivery", "Informou a entrega de um pedido"),
            rule("POST", "orders/{id}/produce", "Criou um pacote para um item de pedido"),
            rule("POST", "sales", "Registrou uma venda"),
            rule("PUT", "sales/{id}", "Alterou uma venda"),
            rule("DELETE", "sales/{id}", "Removeu uma venda"),
            rule("POST", "margins", "Criou uma margem"),
            rule("PUT", "margins/{id}", "Alterou uma margem"),
            rule("DELETE", "margins/{id}", "Removeu uma margem"),
            rule("PUT", "settings", "Alterou as configurações da loja"));

    private ActivityLabels() {
    }

    public static String of(String method, String path) {
        return RULES.stream()
                .filter(r -> r.method().equals(method) && r.path().matcher(path).matches())
                .map(Rule::label)
                .findFirst()
                .orElse(method + " " + path);
    }
}
