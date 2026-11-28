package com.chamaessencia.config;

import com.chamaessencia.apitoken.ActivityLabels;
import com.chamaessencia.apitoken.ApiActivity;
import com.chamaessencia.apitoken.ApiActivityRepository;
import com.chamaessencia.apitoken.ApiToken;
import com.chamaessencia.apitoken.ApiTokenService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;

/**
 * Autentica as chamadas do servidor MCP pelo token pessoal, no header {@value #HEADER}. O MCP fala com o
 * backend pela rede interna; o gateway nginx apaga esse header em tudo o que vem de fora. O token recebe
 * ROLE_API (consulta) e, se permitir escrita, SCOPE_WRITE; o que cada um alcança está no SecurityConfig.
 */
@Component
public class ApiTokenFilter extends OncePerRequestFilter {

    public static final String HEADER = "X-Api-Token";
    public static final String ATTRIBUTE = "chamaessencia.apiToken";

    private static final Logger log = LoggerFactory.getLogger(ApiTokenFilter.class);
    private static final Set<String> READ_METHODS = Set.of("GET", "HEAD", "OPTIONS");

    private final ApiTokenService tokens;
    private final ApiActivityRepository activity;

    public ApiTokenFilter(ApiTokenService tokens, ApiActivityRepository activity) {
        this.tokens = tokens;
        this.activity = activity;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return request.getHeader(HEADER) == null;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        // Quem manda o token do conector é tratado só por ele, mesmo que envie também um login do site.
        SecurityContextHolder.clearContext();
        Optional<ApiToken> resolved = tokens.resolve(request.getHeader(HEADER));
        if (resolved.isEmpty()) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            response.setContentType("application/json;charset=UTF-8");
            response.getWriter().write("{\"message\":\"Token de API inválido, revogado ou vencido.\"}");
            return;
        }
        ApiToken token = resolved.get();
        List<SimpleGrantedAuthority> authorities = new ArrayList<>();
        authorities.add(new SimpleGrantedAuthority("ROLE_API"));
        if (token.isCanWrite()) {
            authorities.add(new SimpleGrantedAuthority("SCOPE_WRITE"));
        }
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(token.getUserId(), null, authorities));
        request.setAttribute(ATTRIBUTE, token);
        boolean writes = writes(request);
        boolean completed = false;
        try {
            chain.doFilter(request, response);
            completed = true;
        } finally {
            if (writes) {
                record(token, request, completed ? response.getStatus() : 500);
            }
        }
    }

    /** A simulação de pacote usa POST mas não grava nada. */
    private static boolean writes(HttpServletRequest request) {
        return !READ_METHODS.contains(request.getMethod()) && !"/api/batches/preview".equals(request.getRequestURI());
    }

    private void record(ApiToken token, HttpServletRequest request, int status) {
        try {
            activity.save(new ApiActivity(token.getUserId(), token.getName(),
                    ActivityLabels.of(request.getMethod(), request.getRequestURI()), status));
        } catch (RuntimeException e) {
            log.warn("Não foi possível registrar a atividade do conector: {}", e.getMessage());
        }
    }
}
