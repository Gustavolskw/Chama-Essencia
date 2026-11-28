package com.chamaessencia.apitoken;

import org.springframework.data.mongodb.repository.MongoRepository;

import java.util.List;

public interface ApiActivityRepository extends MongoRepository<ApiActivity, String> {

    List<ApiActivity> findTop50ByUserIdOrderByAtDesc(String userId);
}
