package com.chamaessencia.apitoken;

import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.Indexed;
import org.springframework.data.mongodb.core.mapping.Document;

import java.time.Instant;

/** Uma alteração feita pelo conector de IA. Guardada por 180 dias. */
@Document("api_activity")
public class ApiActivity {

    @Id
    private String id;
    @Indexed
    private String userId;
    private String tokenName;
    private String action;
    /** Resposta HTTP: 2xx = feita; outra = recusada. */
    private int status;
    @Indexed(expireAfter = "180d")
    private Instant at = Instant.now();

    public ApiActivity() {
    }

    public ApiActivity(String userId, String tokenName, String action, int status) {
        this.userId = userId;
        this.tokenName = tokenName;
        this.action = action;
        this.status = status;
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getUserId() { return userId; }
    public void setUserId(String userId) { this.userId = userId; }
    public String getTokenName() { return tokenName; }
    public void setTokenName(String tokenName) { this.tokenName = tokenName; }
    public String getAction() { return action; }
    public void setAction(String action) { this.action = action; }
    public int getStatus() { return status; }
    public void setStatus(int status) { this.status = status; }
    public Instant getAt() { return at; }
    public void setAt(Instant at) { this.at = at; }
}
