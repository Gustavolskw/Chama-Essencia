package com.chamaessencia.common;

import java.time.LocalDate;
import java.time.ZoneId;

/** "Hoje" sempre no fuso da loja, independentemente do fuso do servidor. */
public final class Dates {

    public static final ZoneId STORE_ZONE = ZoneId.of("America/Sao_Paulo");

    private Dates() {
    }

    public static LocalDate today() {
        return LocalDate.now(STORE_ZONE);
    }
}
