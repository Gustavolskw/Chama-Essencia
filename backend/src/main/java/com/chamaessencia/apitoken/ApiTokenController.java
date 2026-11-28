package com.chamaessencia.apitoken;

import com.chamaessencia.apitoken.ApiTokenService.CreateRequest;
import com.chamaessencia.apitoken.ApiTokenService.TokenResponse;
import com.chamaessencia.common.CurrentUser;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.List;

/**
 * Site (Meu perfil): tokens do conector de IA e o que ele alterou. Só o usuário logado no site chega aqui; o
 * próprio token não tem acesso a estas rotas.
 */
@RestController
@RequestMapping("/api/account")
public class ApiTokenController {

    public record ActivityView(String tokenName, String action, boolean done, Instant at) {
    }

    private final ApiTokenService tokens;
    private final ApiActivityRepository activity;

    public ApiTokenController(ApiTokenService tokens, ApiActivityRepository activity) {
        this.tokens = tokens;
        this.activity = activity;
    }

    @GetMapping("/tokens")
    public List<TokenResponse> list() {
        return tokens.list(CurrentUser.id());
    }

    /** O token completo só aparece nesta resposta. */
    @PostMapping("/tokens")
    @ResponseStatus(HttpStatus.CREATED)
    public TokenResponse create(@Valid @RequestBody CreateRequest req) {
        return tokens.create(CurrentUser.id(), req);
    }

    @DeleteMapping("/tokens/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void revoke(@PathVariable String id) {
        tokens.revoke(CurrentUser.id(), id);
    }

    @GetMapping("/activity")
    public List<ActivityView> activity() {
        return activity.findTop50ByUserIdOrderByAtDesc(CurrentUser.id()).stream()
                .map(a -> new ActivityView(a.getTokenName(), a.getAction(), a.getStatus() < 300, a.getAt()))
                .toList();
    }
}
