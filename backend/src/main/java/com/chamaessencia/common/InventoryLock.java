package com.chamaessencia.common;

import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Supplier;

import org.bson.Document;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/**
 * Trava única para tudo que mexe na disponibilidade de velas (pacotes, vendas e pedidos). Sem ela, duas
 * requisições ao mesmo tempo poderiam ler o mesmo saldo e vender/reservar a mesma vela duas vezes.
 * Combina uma trava local (mesma instância) com um documento no MongoDB (várias réplicas do backend).
 * É reentrante: uma operação protegida pode chamar outra.
 */
@Component
public class InventoryLock {

    private static final String COLLECTION = "locks";
    private static final String ID = "inventory";
    /** Se uma instância morrer segurando a trava, ela expira sozinha. */
    private static final long LEASE_SECONDS = 60;
    private static final long WAIT_MILLIS = 15_000;

    private final MongoTemplate mongo;
    private final ReentrantLock local = new ReentrantLock(true);

    public InventoryLock(MongoTemplate mongo) {
        this.mongo = mongo;
    }

    public <T> T run(Supplier<T> action) {
        long deadline = System.currentTimeMillis() + WAIT_MILLIS;
        boolean locked;
        try {
            locked = local.tryLock(WAIT_MILLIS, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw busy();
        }
        if (!locked) {
            throw busy();
        }
        try {
            if (local.getHoldCount() > 1) {
                return action.get();
            }
            String owner = UUID.randomUUID().toString();
            acquire(owner, deadline);
            try {
                return action.get();
            } finally {
                mongo.remove(Query.query(Criteria.where("_id").is(ID).and("owner").is(owner)), COLLECTION);
            }
        } finally {
            local.unlock();
        }
    }

    private void acquire(String owner, long deadline) {
        while (true) {
            try {
                // Só casa se a trava estiver vencida; se estiver em uso, o upsert tenta inserir o mesmo _id e falha.
                mongo.findAndModify(
                        Query.query(Criteria.where("_id").is(ID).and("expiresAt").lt(Instant.now())),
                        new Update().set("owner", owner).set("expiresAt", Instant.now().plusSeconds(LEASE_SECONDS)),
                        FindAndModifyOptions.options().upsert(true).returnNew(true),
                        Document.class, COLLECTION);
                return;
            } catch (DuplicateKeyException inUse) {
                if (System.currentTimeMillis() > deadline) {
                    throw busy();
                }
                try {
                    Thread.sleep(50);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw busy();
                }
            }
        }
    }

    private static ApiException busy() {
        return new ApiException(HttpStatus.CONFLICT, "O sistema está processando outra alteração. Tente novamente.");
    }
}
