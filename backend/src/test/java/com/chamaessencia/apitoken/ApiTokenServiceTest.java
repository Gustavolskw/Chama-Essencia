package com.chamaessencia.apitoken;

import com.chamaessencia.apitoken.ApiTokenService.CreateRequest;
import com.chamaessencia.common.ApiException;
import com.chamaessencia.user.User;
import com.chamaessencia.user.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ApiTokenServiceTest {

    private final ApiTokenRepository tokens = mock(ApiTokenRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final PasswordEncoder encoder = new BCryptPasswordEncoder(4);
    private final ApiTokenService service = new ApiTokenService(tokens, users, encoder);
    private final User user = mock(User.class);

    @BeforeEach
    void setUp() {
        when(user.getPasswordHash()).thenReturn(encoder.encode("Senha@Forte1"));
        when(user.isSetupRequired()).thenReturn(false);
        when(users.findById("u1")).thenReturn(Optional.of(user));
        when(tokens.save(any())).thenAnswer(i -> i.getArgument(0));
        when(tokens.findByUserIdOrderByCreatedAtDesc("u1")).thenReturn(List.of());
    }

    private static CreateRequest request(int days, String password) {
        return new CreateRequest("Claude", days, true, password);
    }

    private ApiToken stored(String value, Instant expires) {
        ApiToken t = new ApiToken();
        t.setUserId("u1");
        t.setExpiresAt(expires);
        when(tokens.findByTokenHash(ApiTokenService.hash(value))).thenReturn(Optional.of(t));
        return t;
    }

    @Test
    void criaTokenMostradoUmaVezEGravaSoOHash() {
        var created = service.create("u1", request(90, "Senha@Forte1"));
        assertTrue(ApiTokenService.FORMAT.matcher(created.token()).matches());

        var saved = ArgumentCaptor.forClass(ApiToken.class);
        verify(tokens).save(saved.capture());
        assertEquals(ApiTokenService.hash(created.token()), saved.getValue().getTokenHash());
        assertNotEquals(created.token(), saved.getValue().getTokenHash());
        assertEquals(created.token().substring(0, 10), saved.getValue().getPrefix());
        assertTrue(saved.getValue().getExpiresAt().isBefore(Instant.now().plus(Duration.ofDays(91))));
    }

    @Test
    void exigeSenhaAtualValidadePermitidaEPrimeiroAcessoConcluido() {
        assertThrows(ApiException.class, () -> service.create("u1", request(90, "errada")));
        assertThrows(ApiException.class, () -> service.create("u1", request(9999, "Senha@Forte1")));
        when(user.isSetupRequired()).thenReturn(true);
        assertThrows(ApiException.class, () -> service.create("u1", request(90, "Senha@Forte1")));
        verify(tokens, never()).save(any());
    }

    @Test
    void aceitaSoTokenValido() {
        String value = "ce_" + "a".repeat(43);
        ApiToken t = stored(value, Instant.now().plus(Duration.ofDays(1)));
        assertTrue(service.resolve(value).isPresent());
        assertNotNull(t.getLastUsedAt());

        assertTrue(service.resolve(null).isEmpty());
        assertTrue(service.resolve("cf_" + "a".repeat(43)).isEmpty());
        assertTrue(service.resolve("ce_curto").isEmpty());

        t.setRevokedAt(Instant.now());
        assertTrue(service.resolve(value).isEmpty());
        t.setRevokedAt(null);
        t.setExpiresAt(Instant.now().minusSeconds(1));
        assertTrue(service.resolve(value).isEmpty());
    }

    @Test
    void tokenDeUsuarioRemovidoNaoVale() {
        String value = "ce_" + "b".repeat(43);
        stored(value, Instant.now().plus(Duration.ofDays(1)));
        when(users.findById(anyString())).thenReturn(Optional.empty());
        assertTrue(service.resolve(value).isEmpty());
    }

    @Test
    void recuperarASenhaRevogaTodos() {
        ApiToken a = new ApiToken();
        ApiToken b = new ApiToken();
        when(tokens.findByUserIdOrderByCreatedAtDesc("u1")).thenReturn(List.of(a, b));
        service.revokeAll("u1");
        assertNotNull(a.getRevokedAt());
        assertNotNull(b.getRevokedAt());
    }
}
