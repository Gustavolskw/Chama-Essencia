import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, Router } from 'express';
import { Backend, TOKEN_FORMAT } from './api.js';
import { type ClientInfo, Clients, isLoopback } from './clients.js';
import type { Config } from './config.js';
import { esc, page, STYLE } from './pages.js';
import { now, safeEqual, Sealer, sha256b64url, UsedIds } from './seal.js';

/**
 * Servidor de autorização OAuth 2.1 do conector, sem login nem cadastro próprios: a "credencial" apresentada
 * é o token pessoal (ce_...) criado no site, em Meu perfil.
 *
 * - Descoberta: RFC 9728 (recurso protegido) + RFC 8414 (servidor de autorização).
 * - Identidade do cliente: documento por URL (CIMD, preferido pela especificação MCP) ou registro dinâmico
 *   (RFC 7591), sem estado: o client_id é um envelope cifrado com os retornos permitidos.
 * - PKCE S256 obrigatório, código de uso único que vence em 5 minutos e "iss" em toda resposta (RFC 9207).
 * - Access token de 1 h e refresh token de 30 dias com rotação. Ambos levam o token pessoal cifrado: o backend
 *   continua sendo a autoridade (revogou no site, parou de funcionar).
 */
export const ACCESS_TTL = 3600;
export const REFRESH_TTL = 30 * 24 * 3600;
const CODE_TTL = 300;
export const SCOPE = 'chamaessencia';

interface SealedClient { r: string[]; n: string }
interface CodeInfo { pat: string; c: string; ru: string; cc: string; jti: string; exp: number }
export interface AccessInfo { pat: string; c: string; exp: number }
interface RefreshInfo { pat: string; c: string; jti: string; exp: number }

interface AuthParams {
  client_id: string; redirect_uri: string; state: string; code_challenge: string;
  code_challenge_method: string; response_type: string; scope: string; resource: string;
}

export function oauthRouter(cfg: Config, sealer: Sealer, backend: Backend, clients: Clients): Router {
  const router = Router();
  const used = new UsedIds();
  const issuer = cfg.publicUrl;

  /** O recurso pedido (RFC 8707), se informado, tem de ser este servidor. */
  const resourceOk = (resource: string) =>
    !resource || [issuer, `${issuer}/mcp`].includes(resource.replace(/\/+$/, ''));

  const resourceMetadata = {
    resource: `${issuer}/mcp`,
    authorization_servers: [issuer],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'Chama & Essência',
  };
  router.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'],
    (_req, res) => { res.json(resourceMetadata); });

  router.get(['/.well-known/oauth-authorization-server', '/.well-known/openid-configuration'], (_req, res) => {
    res.json({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      scopes_supported: [SCOPE],
      service_documentation: `${issuer}/ajuda`,
    });
  });

  router.get('/oauth/style.css', (_req, res) => {
    res.type('text/css').set('Cache-Control', 'public, max-age=3600').send(STYLE);
  });

  // ------------------------------------------------------------------ registro dinâmico (RFC 7591)
  router.post('/oauth/register', express.json({ limit: '16kb' }), (req, res) => {
    const body = (req.body ?? {}) as { redirect_uris?: unknown; client_name?: unknown };
    const asked = Array.isArray(body.redirect_uris)
      ? body.redirect_uris.filter((u): u is string => typeof u === 'string' && u.length <= 500) : [];
    // Registra só os retornos permitidos (alguns clientes enviam também esquemas próprios, que ficam de fora).
    const uris = asked.filter(u => clients.redirectAllowed(u)).slice(0, 8);
    if (uris.length === 0) {
      console.warn(`Registro recusado; retornos pedidos: ${JSON.stringify(asked.slice(0, 5))}`);
      res.status(400).json({ error: 'invalid_redirect_uri',
        error_description: 'Endereço de retorno não autorizado neste servidor.' });
      return;
    }
    const name = typeof body.client_name === 'string' ? body.client_name.slice(0, 80) : 'Assistente de IA';
    const clientId = sealer.seal('client', { r: uris, n: name } satisfies SealedClient);
    res.status(201).json({
      client_id: clientId,
      client_id_issued_at: now(),
      client_name: name,
      redirect_uris: uris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      scope: SCOPE,
    });
  });

  // ------------------------------------------------------------------ autorização
  const resolveClient = async (clientId: string): Promise<ClientInfo | null> => {
    if (clientId.startsWith('https://')) return clients.fromMetadata(clientId);
    const sealed = sealer.open<SealedClient>('client', clientId);
    return sealed ? { redirects: sealed.r, name: sealed.n } : null;
  };

  const readParams = (src: Record<string, unknown>): AuthParams => {
    const s = (k: string) => (typeof src[k] === 'string' ? (src[k] as string) : '');
    return {
      client_id: s('client_id'), redirect_uri: s('redirect_uri'), state: s('state'), code_challenge: s('code_challenge'),
      code_challenge_method: s('code_challenge_method'), response_type: s('response_type'), scope: s('scope'),
      resource: s('resource'),
    };
  };

  const fail = (res: Response, message: string) =>
    page(res, 400, 'Erro', `<h1>Não foi possível conectar</h1><div class="error">${esc(message)}</div>`);

  const redirectBack = (res: Response, p: AuthParams, params: Record<string, string>) => {
    const u = new URL(p.redirect_uri);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    if (p.state) u.searchParams.set('state', p.state);
    u.searchParams.set('iss', issuer);
    res.redirect(302, u.toString());
  };

  /**
   * Valida cliente e retorno (erros aqui NÃO redirecionam: ainda não se confia na redirect_uri) e depois os
   * demais parâmetros. Devolve null se já respondeu.
   */
  const validate = async (res: Response, p: AuthParams): Promise<ClientInfo | null> => {
    const client = await resolveClient(p.client_id);
    if (!client) {
      fail(res, 'Aplicativo não reconhecido. Remova o conector no aplicativo e adicione de novo.');
      return null;
    }
    if (!clients.redirectMatches(client.redirects, p.redirect_uri)) {
      fail(res, 'Endereço de retorno não autorizado.');
      return null;
    }
    if (p.response_type !== 'code') {
      redirectBack(res, p, { error: 'unsupported_response_type', error_description: 'Use response_type=code.' });
      return null;
    }
    if (!p.code_challenge || p.code_challenge_method !== 'S256') {
      redirectBack(res, p, { error: 'invalid_request', error_description: 'PKCE S256 é obrigatório.' });
      return null;
    }
    if (!resourceOk(p.resource)) {
      redirectBack(res, p, { error: 'invalid_target', error_description: 'Recurso desconhecido.' });
      return null;
    }
    return client;
  };

  const form = (res: Response, p: AuthParams, client: ClientInfo, error?: string) => {
    const target = new URL(p.redirect_uri);
    const hidden = (Object.keys(p) as (keyof AuthParams)[])
      .map(k => `<input type="hidden" name="${k}" value="${esc(p[k])}">`).join('');
    const local = isLoopback(p.redirect_uri)
      ? '<p class="warn">O retorno é para um programa neste computador. Só autorize se foi você que iniciou a '
        + 'conexão agora.</p>' : '';
    page(res, error ? 400 : 200, 'Conectar assistente', `
<h1>Conectar um assistente de IA</h1>
<div class="target"><b>${esc(client.name)}</b><br><span class="muted">O acesso será devolvido para
<b>${esc(target.host)}</b></span></div>
${local}
<p>Ele poderá consultar os dados da loja (estoque, produção, pedidos, vendas e balanço) e, se o seu token permitir,
registrar e alterar. Ele não acessa login, senha, usuários nem convites.</p>
${error ? `<div class="error">${esc(error)}</div>` : ''}
<form method="post" action="/oauth/authorize" autocomplete="off">${hidden}
<label for="token">Token de acesso por IA</label>
<input id="token" name="token" type="password" required placeholder="ce_..." spellcheck="false" autocapitalize="off">
<p class="muted">Crie o token no site em <b>Meu perfil → Acesso por IA</b>. Use "Só consultar" se quiser que o
assistente apenas leia. Você pode revogar quando quiser.</p>
<div class="row"><button class="ghost" type="submit" name="action" value="deny" formnovalidate>Cancelar</button>
<button type="submit" name="action" value="allow">Autorizar</button></div>
</form>`, target.origin);
  };

  router.get('/oauth/authorize', async (req, res) => {
    const p = readParams(req.query as Record<string, unknown>);
    const client = await validate(res, p);
    if (client) form(res, p, client);
  });

  router.post('/oauth/authorize', express.urlencoded({ extended: false, limit: '16kb' }), async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const p = readParams(body);
    const client = await validate(res, p);
    if (!client) return;
    if (body.action !== 'allow') {
      return redirectBack(res, p, { error: 'access_denied', error_description: 'O usuário cancelou.' });
    }
    const pat = typeof body.token === 'string' ? body.token.trim() : '';
    if (!TOKEN_FORMAT.test(pat)) return form(res, p, client, 'O token tem o formato ce_ seguido de 43 caracteres.');
    const check = await backend.check(pat);
    if (check === 'invalid') return form(res, p, client, 'Token inválido, revogado ou vencido.');
    if (check === 'unavailable') return form(res, p, client, 'Sistema indisponível agora. Tente de novo.');

    const code = sealer.seal('code', {
      pat, c: sha256b64url(p.client_id), ru: p.redirect_uri, cc: p.code_challenge, jti: randomUUID(),
      exp: now() + CODE_TTL,
    } satisfies CodeInfo);
    redirectBack(res, p, { code });
  });

  // ------------------------------------------------------------------ token
  const tokenError = (res: Response, error: string, description: string, status = 400) => {
    res.status(status).set('Cache-Control', 'no-store').json({ error, error_description: description });
  };

  const issue = (res: Response, pat: string, c: string) => {
    res.set('Cache-Control', 'no-store').set('Pragma', 'no-cache').json({
      access_token: sealer.seal('access', { pat, c, exp: now() + ACCESS_TTL } satisfies AccessInfo),
      token_type: 'Bearer',
      expires_in: ACCESS_TTL,
      refresh_token: sealer.seal('refresh', { pat, c, jti: randomUUID(), exp: now() + REFRESH_TTL } satisfies RefreshInfo),
      scope: SCOPE,
    });
  };

  router.post('/oauth/token', express.urlencoded({ extended: false, limit: '16kb' }), async (req: Request, res) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const s = (k: string) => (typeof b[k] === 'string' ? (b[k] as string) : '');
    const clientId = s('client_id');
    if (!clients.isMetadataClientId(clientId) && !sealer.open<SealedClient>('client', clientId)) {
      return tokenError(res, 'invalid_client', 'Cliente desconhecido.', 401);
    }
    if (!resourceOk(s('resource'))) return tokenError(res, 'invalid_target', 'Recurso desconhecido.');
    // Código e refresh token ficam presos ao client_id que os pediu.
    const c = sha256b64url(clientId);

    if (s('grant_type') === 'authorization_code') {
      const code = sealer.open<CodeInfo>('code', s('code'));
      if (!code || !safeEqual(code.c, c)) return tokenError(res, 'invalid_grant', 'Código inválido ou vencido.');
      if (s('redirect_uri') !== code.ru) return tokenError(res, 'invalid_grant', 'redirect_uri diferente da autorização.');
      const verifier = s('code_verifier');
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !safeEqual(sha256b64url(verifier), code.cc)) {
        return tokenError(res, 'invalid_grant', 'PKCE inválido.');
      }
      if (!used.use(code.jti, code.exp)) return tokenError(res, 'invalid_grant', 'Código já usado.');
      return issue(res, code.pat, c);
    }

    if (s('grant_type') === 'refresh_token') {
      const refresh = sealer.open<RefreshInfo>('refresh', s('refresh_token'));
      if (!refresh || !safeEqual(refresh.c, c)) {
        return tokenError(res, 'invalid_grant', 'Refresh token inválido ou vencido.');
      }
      const check = await backend.check(refresh.pat);
      if (check === 'invalid') return tokenError(res, 'invalid_grant', 'O token pessoal foi revogado ou venceu.');
      if (check === 'unavailable') return tokenError(res, 'temporarily_unavailable', 'Tente de novo.', 503);
      // Rotação: cada refresh token vale uma vez (marcado só depois da checagem, para não queimar em falha temporária).
      if (!used.use(refresh.jti, refresh.exp)) return tokenError(res, 'invalid_grant', 'Refresh token já usado.');
      return issue(res, refresh.pat, c);
    }

    tokenError(res, 'unsupported_grant_type', 'Use authorization_code ou refresh_token.');
  });

  return router;
}
