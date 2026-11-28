import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import express, { type NextFunction, type Request, type Response } from 'express';
import { pathToFileURL } from 'node:url';
import { Backend, type TokenInfo } from './api.js';
import { Clients, type FetchMetadata, fetchMetadata } from './clients.js';
import { type Config, loadConfig } from './config.js';
import { type AccessInfo, oauthRouter, SCOPE } from './oauth.js';
import { Sealer } from './seal.js';
import { buildServer } from './tools/index.js';

/**
 * Servidor MCP remoto do Chama & Essência (Streamable HTTP, sem estado). Atende clientes do protocolo atual
 * (2026-07-28) e os das revisões de 2025 no mesmo endereço. Rotas:
 *   /mcp                         MCP (access token OAuth, ou o próprio token pessoal como Bearer)
 *   /.well-known/oauth-*         descoberta OAuth
 *   /oauth/*                     registro, autorização e emissão de tokens
 * Só conversa com o backend; não tem banco.
 */
export function createApp(cfg: Config, download: FetchMetadata = fetchMetadata): express.Express {
  const sealer = new Sealer(cfg.tokenKey);
  const backend = new Backend(cfg.backendUrl);
  const clients = new Clients(cfg.extraRedirectUris, cfg.extraClientHosts, download);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback, uniquelocal');

  app.get('/mcp-health', (_req, res) => { res.json({ status: 'ok' }); });
  app.use(oauthRouter(cfg, sealer, backend, clients));

  const handler = createMcpHandler(ctx => {
    const extra = ctx.authInfo!.extra as { info: TokenInfo };
    return buildServer(backend, ctx.authInfo!.token, extra.info);
  }, { onerror: error => console.error('MCP:', error.message) });
  const mcp = toNodeHandler(handler);

  const reject = (res: Response, status: number, message: string) =>
    res.status(status).json({ jsonrpc: '2.0', error: { code: -32001, message }, id: null });

  const unauthorized = (res: Response, invalid: boolean) => {
    res.set('WWW-Authenticate',
      `Bearer resource_metadata="${cfg.publicUrl}/.well-known/oauth-protected-resource", scope="${SCOPE}"`
      + (invalid ? ', error="invalid_token", error_description="Token inválido, revogado ou vencido"' : ''));
    reject(res, 401, 'Autenticação necessária.');
  };

  /**
   * Aceita o access token do OAuth ou, para clientes que só permitem um cabeçalho fixo, o próprio token
   * pessoal. Nos dois casos o backend confirma o token a cada chamada (revogação imediata).
   */
  const requireToken = async (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? '';
    const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
    if (!bearer) return unauthorized(res, false);
    const pat = bearer.startsWith('ce_') ? bearer : sealer.open<AccessInfo>('access', bearer)?.pat;
    if (!pat) return unauthorized(res, true);
    const info = await backend.check(pat);
    if (info === 'invalid') return unauthorized(res, true);
    if (info === 'unavailable') return reject(res, 503, 'Sistema indisponível. Tente de novo.');
    Object.assign(req, { auth: { token: pat, clientId: SCOPE, scopes: [SCOPE], extra: { info } } });
    next();
  };

  app.all('/mcp', requireToken, express.json({ limit: '1mb' }), (req, res) => { void mcp(req, res, req.body); });

  app.use((_req, res) => { res.status(404).json({ error: 'not_found' }); });
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (error as { status?: number }).status ?? 500;
    if (status >= 500) console.error(error);
    if (!res.headersSent) res.status(status).json({ error: status >= 500 ? 'server_error' : 'invalid_request' });
  });
  return app;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const cfg = loadConfig();
  createApp(cfg).listen(cfg.port, '0.0.0.0', () => {
    console.log(`Chama & Essência MCP em :${cfg.port} (público: ${cfg.publicUrl}/mcp)`);
    if (!/^https:|^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(cfg.publicUrl)) {
      console.warn('Atenção: o endereço público não usa HTTPS; os assistentes não conseguirão conectar.');
    }
  });
}
