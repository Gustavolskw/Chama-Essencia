/**
 * Quem pode receber o código de autorização. Um site qualquer não consegue se passar por um provedor de IA:
 * só são aceitos os endereços de retorno conhecidos, o loopback do próprio computador e os que o dono do
 * sistema acrescentar no .env.
 */
const FIXED_CALLBACKS = [
  // Claude (web, desktop e celular)
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
  // ChatGPT (endereço estável, usado quando o servidor informa "iss" nas respostas)
  'https://chatgpt.com/connector_platform_oauth_redirect',
  // VS Code e Cursor na web
  'https://vscode.dev/redirect',
  'https://insiders.vscode.dev/redirect',
  'https://www.cursor.com/agents/mcp/oauth/callback',
];

/** ChatGPT também usa um endereço por conexão. */
const CHATGPT_PER_CONNECTION = /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,200}$/;

/** Domínios dos quais aceitamos baixar o documento de identidade do cliente (CIMD). */
const CLIENT_HOSTS = ['claude.ai', 'claude.com', 'chatgpt.com', 'vscode.dev', 'insiders.vscode.dev'];

const LOOPBACK = new Set(['localhost', '127.0.0.1']);

function parse(uri: string): URL | null {
  try {
    return new URL(uri);
  } catch {
    return null;
  }
}

export function isLoopback(uri: string): boolean {
  const u = parse(uri);
  return !!u && u.protocol === 'http:' && LOOPBACK.has(u.hostname) && !u.username && !u.password && !u.hash;
}

export interface ClientInfo {
  redirects: string[];
  name: string;
}

export type FetchMetadata = (url: string) => Promise<unknown>;

const MAX_METADATA_BYTES = 32 * 1024;

/** Baixa o documento do cliente: sem seguir redirecionamento, com limite de tempo e de tamanho. */
export const fetchMetadata: FetchMetadata = async url => {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { Accept: 'application/json' } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_METADATA_BYTES) throw new Error('documento grande demais');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
};

export class Clients {
  private readonly callbacks: Set<string>;
  private readonly hosts: Set<string>;
  private readonly cache = new Map<string, { info: ClientInfo; until: number }>();

  constructor(extraRedirects: string[], extraHosts: string[], private readonly download: FetchMetadata) {
    this.callbacks = new Set([...FIXED_CALLBACKS, ...extraRedirects]);
    this.hosts = new Set([...CLIENT_HOSTS, ...extraHosts]);
  }

  redirectAllowed(uri: string): boolean {
    return this.callbacks.has(uri) || CHATGPT_PER_CONNECTION.test(uri) || isLoopback(uri);
  }

  /** O retorno pedido é permitido e foi registrado pelo cliente (loopback ignora a porta, RFC 8252). */
  redirectMatches(registered: string[], uri: string): boolean {
    if (!this.redirectAllowed(uri)) return false;
    if (registered.includes(uri)) return true;
    if (!isLoopback(uri)) return false;
    const asked = new URL(uri);
    return registered.filter(isLoopback).some(r => {
      const x = new URL(r);
      return x.hostname === asked.hostname && x.pathname === asked.pathname && x.search === asked.search;
    });
  }

  /** O client_id é uma URL de documento de identidade (CIMD) de um domínio aceito? */
  isMetadataClientId(clientId: string): boolean {
    const u = parse(clientId);
    return !!u && u.protocol === 'https:' && this.hosts.has(u.hostname) && !u.port && !u.username && !u.password
      && !u.hash && u.pathname.length > 1 && clientId.length <= 500 && u.href === clientId;
  }

  async fromMetadata(clientId: string): Promise<ClientInfo | null> {
    if (!this.isMetadataClientId(clientId)) return null;
    const cached = this.cache.get(clientId);
    if (cached && cached.until > Date.now()) return cached.info;
    try {
      const doc = await this.download(clientId) as
        { client_id?: unknown; client_name?: unknown; redirect_uris?: unknown } | null;
      if (!doc || doc.client_id !== clientId || !Array.isArray(doc.redirect_uris)) return null;
      const redirects = doc.redirect_uris.filter((u): u is string => typeof u === 'string').slice(0, 50);
      const name = typeof doc.client_name === 'string' ? doc.client_name.slice(0, 80) : new URL(clientId).hostname;
      const info = { redirects, name };
      if (this.cache.size >= 100) this.cache.clear();
      this.cache.set(clientId, { info, until: Date.now() + 3600_000 });
      return info;
    } catch {
      return null;
    }
  }
}
