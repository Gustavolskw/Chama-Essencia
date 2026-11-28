package com.chamaessencia.apitoken;

import com.chamaessencia.common.ApiException;
import com.chamaessencia.user.User;
import com.chamaessencia.user.UserRepository;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Tokens pessoais do conector de IA. Formato: "ce_" + 43 caracteres aleatórios (256 bits). Mostrado uma única
 * vez; o banco guarda só o SHA-256. Validade obrigatória, permissão de consulta ou consulta e escrita, e
 * revogação imediata. O que o token alcança é definido no {@code SecurityConfig}: só as rotas operacionais.
 */
@Service
public class ApiTokenService {

    public static final Pattern FORMAT = Pattern.compile("^ce_[A-Za-z0-9_-]{43}$");
    static final Set<Integer> ALLOWED_DAYS = Set.of(30, 90, 180, 365);
    static final int MAX_ACTIVE = 10;
    /** "Último uso" é gravado no máximo uma vez por minuto. */
    private static final Duration TOUCH_INTERVAL = Duration.ofMinutes(1);

    private static final SecureRandom RANDOM = new SecureRandom();

    private final ApiTokenRepository tokens;
    private final UserRepository users;
    private final PasswordEncoder encoder;

    public ApiTokenService(ApiTokenRepository tokens, UserRepository users, PasswordEncoder encoder) {
        this.tokens = tokens;
        this.users = users;
        this.encoder = encoder;
    }

    public record CreateRequest(
            @NotBlank(message = "dê um nome ao token") @Size(max = 60) String name,
            @NotNull(message = "informe a validade") Integer days,
            boolean canWrite,
            @NotBlank(message = "informe a senha atual") String currentPassword) {
    }

    /** O campo {@code token} só vem preenchido na criação. */
    public record TokenResponse(String id, String name, String prefix, boolean canWrite, Instant createdAt,
                                Instant expiresAt, Instant lastUsedAt, Instant revokedAt, boolean active,
                                String token) {
    }

    public List<TokenResponse> list(String userId) {
        Instant now = Instant.now();
        return tokens.findByUserIdOrderByCreatedAtDesc(userId).stream().map(t -> response(t, now, null)).toList();
    }

    public TokenResponse create(String userId, CreateRequest req) {
        User user = users.findById(userId).orElseThrow(() -> ApiException.unauthorized("Não autenticado."));
        if (user.isSetupRequired()) {
            throw ApiException.badRequest("Conclua o primeiro acesso (senha e perguntas de segurança) antes.");
        }
        // Um token dá acesso por meses: exige a senha, como as outras ações sensíveis do perfil.
        if (!encoder.matches(req.currentPassword(), user.getPasswordHash())) {
            throw ApiException.badRequest("Senha atual incorreta.");
        }
        if (!ALLOWED_DAYS.contains(req.days())) {
            throw ApiException.badRequest("Validade: 30, 90, 180 ou 365 dias.");
        }
        Instant now = Instant.now();
        if (tokens.findByUserIdOrderByCreatedAtDesc(userId).stream().filter(t -> t.isUsable(now)).count() >= MAX_ACTIVE) {
            throw ApiException.badRequest("Limite de " + MAX_ACTIVE + " tokens ativos. Revogue algum antes.");
        }
        byte[] raw = new byte[32];
        RANDOM.nextBytes(raw);
        String value = "ce_" + Base64.getUrlEncoder().withoutPadding().encodeToString(raw);

        ApiToken token = new ApiToken();
        token.setUserId(userId);
        token.setName(req.name().trim());
        token.setPrefix(value.substring(0, 10));
        token.setTokenHash(hash(value));
        token.setCanWrite(req.canWrite());
        token.setExpiresAt(now.plus(Duration.ofDays(req.days())));
        return response(tokens.save(token), now, value);
    }

    public void revoke(String userId, String id) {
        ApiToken token = tokens.findByIdAndUserId(id, userId)
                .orElseThrow(() -> ApiException.notFound("Token não encontrado."));
        revoke(token);
    }

    /** Usado quando a senha é recuperada: quem perdeu o acesso à conta não mantém conectores ligados. */
    public void revokeAll(String userId) {
        tokens.findByUserIdOrderByCreatedAtDesc(userId).forEach(this::revoke);
    }

    private void revoke(ApiToken token) {
        if (token.getRevokedAt() == null) {
            token.setRevokedAt(Instant.now());
            tokens.save(token);
        }
    }

    /**
     * Valida um token recebido do conector: formato, existência, não revogado, não vencido e usuário que ainda
     * existe e concluiu o primeiro acesso. Qualquer falha devolve vazio (resposta 401 sem detalhes).
     */
    public Optional<ApiToken> resolve(String value) {
        if (value == null || !FORMAT.matcher(value).matches()) {
            return Optional.empty();
        }
        Instant now = Instant.now();
        Optional<ApiToken> found = tokens.findByTokenHash(hash(value))
                .filter(t -> t.isUsable(now))
                .filter(t -> users.findById(t.getUserId()).map(u -> !u.isSetupRequired()).orElse(false));
        found.ifPresent(t -> {
            if (t.getLastUsedAt() == null || t.getLastUsedAt().isBefore(now.minus(TOUCH_INTERVAL))) {
                t.setLastUsedAt(now);
                tokens.save(t);
            }
        });
        return found;
    }

    static String hash(String value) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static TokenResponse response(ApiToken t, Instant now, String value) {
        return new TokenResponse(t.getId(), t.getName(), t.getPrefix(), t.isCanWrite(), t.getCreatedAt(),
                t.getExpiresAt(), t.getLastUsedAt(), t.getRevokedAt(), t.isUsable(now), value);
    }
}
