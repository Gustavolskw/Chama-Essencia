package com.chamaessencia.config;

import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;

/**
 * Dois tipos de acesso: o usuário logado no site (ROLE_USER, alcança tudo) e o token do conector de IA
 * (ROLE_API), que alcança <b>somente</b> as rotas operacionais abaixo. Qualquer rota fora da lista — login,
 * conta, usuários, convites, tokens e o que for criado no futuro — fica fechada para o token.
 */
@Configuration
public class SecurityConfig {

    /** Lista fechada do que o conector de IA pode usar. */
    private static final String[] OPERATIONAL = {
            "/api/materials/**", "/api/purchases/**", "/api/batches/**", "/api/orders/**", "/api/sales/**",
            "/api/candles/**", "/api/margins/**", "/api/settings/**", "/api/balance/**"
    };

    @Bean
    public SecurityFilterChain filterChain(HttpSecurity http, JwtAuthFilter jwtAuthFilter,
                                           ApiTokenFilter apiTokenFilter) throws Exception {
        return http
                .csrf(csrf -> csrf.disable())
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        // /error precisa ser público: sem isso, um erro 404/405/500 vira 401 e a tela desloga o usuário.
                        .requestMatchers("/api/auth/**", "/error").permitAll()
                        .requestMatchers("/api/integration/token").hasRole("API")
                        .requestMatchers(HttpMethod.GET, OPERATIONAL).hasAnyRole("USER", "API")
                        // Simulação de pacote: não grava nada, vale para token só de consulta.
                        .requestMatchers(HttpMethod.POST, "/api/batches/preview").hasAnyRole("USER", "API")
                        .requestMatchers(OPERATIONAL).hasAnyAuthority("ROLE_USER", "SCOPE_WRITE")
                        .anyRequest().hasRole("USER"))
                .exceptionHandling(e -> e
                        .authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED))
                        // Autenticado sem permissão: responde 403 direto.
                        .accessDeniedHandler((req, res, ex) -> {
                            res.setStatus(HttpStatus.FORBIDDEN.value());
                            res.setContentType("application/json;charset=UTF-8");
                            res.getWriter().write("{\"message\":\"Acesso negado.\"}");
                        }))
                .addFilterBefore(jwtAuthFilter, UsernamePasswordAuthenticationFilter.class)
                .addFilterAfter(apiTokenFilter, JwtAuthFilter.class)
                .build();
    }

    /** Os filtros rodam só dentro da cadeia do Spring Security (não como filtros soltos do servlet). */
    @Bean
    public FilterRegistrationBean<JwtAuthFilter> jwtFilterRegistration(JwtAuthFilter filter) {
        FilterRegistrationBean<JwtAuthFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    public FilterRegistrationBean<ApiTokenFilter> apiTokenFilterRegistration(ApiTokenFilter filter) {
        FilterRegistrationBean<ApiTokenFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }
}
