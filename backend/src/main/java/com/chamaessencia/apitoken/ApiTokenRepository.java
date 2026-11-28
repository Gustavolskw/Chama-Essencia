package com.chamaessencia.apitoken;

import org.springframework.data.mongodb.repository.MongoRepository;

import java.util.List;
import java.util.Optional;

public interface ApiTokenRepository extends MongoRepository<ApiToken, String> {

    Optional<ApiToken> findByTokenHash(String tokenHash);

    List<ApiToken> findByUserIdOrderByCreatedAtDesc(String userId);

    Optional<ApiToken> findByIdAndUserId(String id, String userId);
}
