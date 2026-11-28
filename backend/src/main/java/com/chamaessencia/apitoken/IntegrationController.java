package com.chamaessencia.apitoken;

import com.chamaessencia.config.ApiTokenFilter;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;

/** Usado pelo servidor MCP para conferir o token e saber se ele pode escrever. */
@RestController
public class IntegrationController {

    public record TokenInfo(String name, boolean canWrite, Instant expiresAt) {
    }

    @GetMapping("/api/integration/token")
    public TokenInfo token(HttpServletRequest request) {
        ApiToken token = (ApiToken) request.getAttribute(ApiTokenFilter.ATTRIBUTE);
        return new TokenInfo(token.getName(), token.isCanWrite(), token.getExpiresAt());
    }
}
