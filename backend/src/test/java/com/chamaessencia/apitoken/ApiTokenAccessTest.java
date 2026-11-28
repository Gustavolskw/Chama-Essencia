package com.chamaessencia.apitoken;

import com.chamaessencia.auth.AuthController;
import com.chamaessencia.auth.UsersController;
import com.chamaessencia.config.ApiTokenFilter;
import com.chamaessencia.config.JwtAuthFilter;
import com.chamaessencia.config.JwtService;
import com.chamaessencia.config.SecurityConfig;
import com.chamaessencia.user.UserRepository;
import jakarta.servlet.Filter;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

import java.lang.reflect.Method;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

/** O que cada tipo de acesso alcança. O token do conector de IA nunca chega a login, conta, usuários ou tokens. */
@SpringJUnitWebConfig(ApiTokenAccessTest.App.class)
class ApiTokenAccessTest {

    private static final String WRITE = "ce_" + "w".repeat(43);
    private static final String READ = "ce_" + "r".repeat(43);

    @Configuration
    @EnableWebMvc
    @EnableWebSecurity
    @Import(SecurityConfig.class)
    static class App {
        @Bean
        ApiTokenService apiTokens() {
            return mock(ApiTokenService.class);
        }

        @Bean
        ApiActivityRepository activity() {
            return mock(ApiActivityRepository.class);
        }

        @Bean
        UserRepository users() {
            return mock(UserRepository.class);
        }

        @Bean
        JwtService jwt() {
            return new JwtService("segredo-de-teste-com-mais-de-32-caracteres", 1);
        }

        @Bean
        JwtAuthFilter jwtAuthFilter(JwtService jwt, UserRepository users) {
            return new JwtAuthFilter(jwt, users);
        }

        @Bean
        ApiTokenFilter apiTokenFilter(ApiTokenService tokens, ApiActivityRepository activity) {
            return new ApiTokenFilter(tokens, activity);
        }

        // Classe interna de uma @Configuration: o Spring já a registra sozinho.
        @RestController
        static class Anything {
            @RequestMapping("/**")
            String ok() {
                return "ok";
            }
        }
    }

    @Autowired
    WebApplicationContext context;
    @Autowired
    ApiTokenService tokens;
    @Autowired
    ApiActivityRepository activity;
    @Autowired
    UserRepository users;
    @Autowired
    JwtService jwt;

    private MockMvc mvc;

    private static ApiToken token(boolean canWrite) {
        ApiToken t = new ApiToken();
        t.setUserId("u1");
        t.setName("Claude");
        t.setCanWrite(canWrite);
        return t;
    }

    @BeforeEach
    void setUp() {
        reset(tokens, activity, users);
        when(tokens.resolve(any())).thenReturn(Optional.empty());
        when(tokens.resolve(WRITE)).thenReturn(Optional.of(token(true)));
        when(tokens.resolve(READ)).thenReturn(Optional.of(token(false)));
        when(users.existsById("u1")).thenReturn(true);
        mvc = MockMvcBuilders.webAppContextSetup(context)
                .addFilters(context.getBean("springSecurityFilterChain", Filter.class))
                .build();
    }

    private int status(String method, String path, String apiToken, String bearer) throws Exception {
        var builder = request(HttpMethod.valueOf(method), URI.create(path));
        if (apiToken != null) {
            builder.header(ApiTokenFilter.HEADER, apiToken);
        }
        if (bearer != null) {
            builder.header("Authorization", "Bearer " + bearer);
        }
        return mvc.perform(builder).andReturn().getResponse().getStatus();
    }

    @ParameterizedTest
    @CsvSource({
            "GET,/api/materials", "GET,/api/materials/1", "GET,/api/purchases", "GET,/api/batches",
            "GET,/api/batches/1/finish-preview", "POST,/api/batches/preview", "GET,/api/orders", "GET,/api/sales",
            "GET,/api/sales/customers", "GET,/api/candles", "GET,/api/margins", "GET,/api/settings", "GET,/api/balance"
    })
    void consultasValemParaOsDoisTiposDeToken(String method, String path) throws Exception {
        assertEquals(200, status(method, path, READ, null));
        assertEquals(200, status(method, path, WRITE, null));
    }

    @ParameterizedTest
    @CsvSource({
            "POST,/api/materials", "PUT,/api/materials/1", "DELETE,/api/materials/1", "POST,/api/purchases",
            "PUT,/api/purchases/1", "DELETE,/api/purchases/1", "POST,/api/batches", "PUT,/api/batches/1",
            "POST,/api/batches/1/finish", "DELETE,/api/batches/1", "POST,/api/orders", "PUT,/api/orders/1",
            "POST,/api/orders/1/status", "POST,/api/orders/1/cancel", "POST,/api/orders/1/sell",
            "POST,/api/orders/1/reverse", "PUT,/api/orders/1/delivery", "POST,/api/orders/1/produce",
            "POST,/api/sales", "PUT,/api/sales/1", "DELETE,/api/sales/1", "POST,/api/margins", "PUT,/api/margins/1",
            "DELETE,/api/margins/1", "PUT,/api/settings"
    })
    void escritaExigeTokenComPermissaoDeEscrita(String method, String path) throws Exception {
        assertEquals(403, status(method, path, READ, null));
        assertEquals(200, status(method, path, WRITE, null));
    }

    @ParameterizedTest
    @CsvSource({
            "GET,/api/account", "PUT,/api/account/password", "PUT,/api/account/security-questions",
            "GET,/api/account/tokens", "POST,/api/account/tokens", "DELETE,/api/account/tokens/1",
            "GET,/api/account/activity", "GET,/api/users", "POST,/api/users/invites", "DELETE,/api/users/1",
            "GET,/api/qualquer-rota-futura", "POST,/api/qualquer-rota-futura", "GET,/actuator/env"
    })
    void tokenNuncaAlcancaContaUsuariosNemRotasForaDaLista(String method, String path) throws Exception {
        assertEquals(403, status(method, path, WRITE, null));
        assertEquals(403, status(method, path, READ, null));
    }

    /** Lê as rotas reais das controllers de usuário: uma rota nova nelas continua fechada para o token. */
    @Test
    void nenhumaRotaDeUsuarioEhAlcancadaPeloToken() throws Exception {
        List<String> checked = new ArrayList<>();
        for (Class<?> controller : List.of(AuthController.class, UsersController.class, ApiTokenController.class)) {
            RequestMapping base = AnnotatedElementUtils.findMergedAnnotation(controller, RequestMapping.class);
            for (Method m : controller.getDeclaredMethods()) {
                RequestMapping route = AnnotatedElementUtils.findMergedAnnotation(m, RequestMapping.class);
                if (route == null) {
                    continue;
                }
                String path = base.value()[0] + (route.value().length == 0 ? "" : route.value()[0]);
                // /api/auth é pública (o gateway não deixa o conector chegar lá: o MCP não tem ferramenta para isso).
                if (path.startsWith("/api/auth/")) {
                    continue;
                }
                for (RequestMethod method : route.method()) {
                    String concrete = path.replaceAll("\\{[^}]+}", "1");
                    assertEquals(403, status(method.name(), concrete, WRITE, null), method + " " + concrete);
                    checked.add(method + " " + concrete);
                }
            }
        }
        assertFalse(checked.size() < 9, "rotas conferidas: " + checked);
    }

    @Test
    void tokenInvalidoEh401MesmoComLoginDoSiteJunto() throws Exception {
        String session = jwt.generate("u1", "loja");
        assertEquals(401, status("GET", "/api/materials", "ce_invalido", null));
        assertEquals(401, status("GET", "/api/materials", "ce_invalido", session));
        // Com um token válido, o login do site não amplia o acesso.
        assertEquals(403, status("GET", "/api/users", WRITE, session));
    }

    @Test
    void usuarioDoSiteContinuaComAcessoCompleto() throws Exception {
        String session = jwt.generate("u1", "loja");
        for (String path : List.of("/api/account", "/api/users", "/api/account/tokens", "/api/materials")) {
            assertEquals(200, status("GET", path, null, session), path);
        }
        assertEquals(200, status("POST", "/api/users/invites", null, session));
        assertEquals(403, status("GET", "/api/integration/token", null, session));
        assertEquals(401, status("GET", "/api/materials", null, null));
    }

    @Test
    void registraSoAsAlteracoesFeitasPeloToken() throws Exception {
        status("GET", "/api/materials", WRITE, null);
        status("POST", "/api/batches/preview", WRITE, null);
        verify(activity, never()).save(any());

        status("POST", "/api/orders/abc/sell", WRITE, null);
        var saved = ArgumentCaptor.forClass(ApiActivity.class);
        verify(activity).save(saved.capture());
        assertEquals("Marcou um pedido como vendido", saved.getValue().getAction());
        assertEquals("Claude", saved.getValue().getTokenName());
        assertEquals(200, saved.getValue().getStatus());
    }
}
