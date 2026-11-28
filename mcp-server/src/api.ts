/** Cliente do backend do Chama & Essência (rede interna). O token vai no header X-Api-Token. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export const TOKEN_FORMAT = /^ce_[A-Za-z0-9_-]{43}$/;

export interface TokenInfo {
  name: string;
  canWrite: boolean;
  expiresAt: string;
}

export type Query = Record<string, unknown>;

export class Backend {
  constructor(private readonly baseUrl: string) {}

  async request<T = unknown>(token: string, method: string, path: string, body?: unknown, query?: Query): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    // A simulação usa POST mas não grava.
    const writes = method !== 'GET' && !path.endsWith('/preview');
    const unconfirmed = writes
      ? ' Não dá para saber se a operação foi gravada: consulte antes de tentar de novo.' : ' Tente de novo.';
    let res: Response;
    let text: string;
    try {
      res = await fetch(url, {
        method,
        headers: {
          'X-Api-Token': token,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(60_000),
      });
      text = await res.text();
    } catch {
      throw new ApiError(502, 'O sistema Chama & Essência não respondeu.' + unconfirmed);
    }
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      if (res.status === 401) {
        throw new ApiError(401, 'O token foi revogado ou venceu. Crie outro em Meu perfil → Acesso por IA e '
          + 'reconecte o conector.');
      }
      if (res.status === 403) {
        throw new ApiError(403, 'Este token é só de consulta. Para alterar dados, crie um token de leitura e escrita '
          + 'em Meu perfil → Acesso por IA e reconecte.');
      }
      const message = (data as { message?: string } | null)?.message;
      throw new ApiError(res.status, message
        ?? `Erro ${res.status} no sistema.${res.status >= 500 ? unconfirmed : ''}`);
    }
    return data as T;
  }

  /** Confere o token pessoal e a permissão dele. */
  async check(token: string): Promise<TokenInfo | 'invalid' | 'unavailable'> {
    if (!TOKEN_FORMAT.test(token)) return 'invalid';
    try {
      return await this.request<TokenInfo>(token, 'GET', '/api/integration/token');
    } catch (e) {
      return e instanceof ApiError && e.status === 401 ? 'invalid' : 'unavailable';
    }
  }
}
