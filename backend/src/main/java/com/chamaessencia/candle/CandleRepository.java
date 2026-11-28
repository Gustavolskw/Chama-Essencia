package com.chamaessencia.candle;

import java.util.List;

import org.springframework.data.mongodb.repository.MongoRepository;

public interface CandleRepository extends MongoRepository<Candle, String> {

    List<Candle> findByBatchId(String batchId);

    List<Candle> findByOrderId(String orderId);

    List<Candle> findBySaleId(String saleId);

    void deleteByBatchId(String batchId);
}
