import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * "Envelopes" cifrados com AES-256-GCM: client_id (registro dinâmico), código de autorização e access/refresh
 * token são opacos para quem os recebe e não podem ser alterados. O propósito entra como dado autenticado (AAD):
 * um refresh token não serve como access token, e assim por diante.
 *
 * Nada é gravado: o servidor MCP não tem banco. O token pessoal vai dentro do envelope e o backend continua
 * validando-o em toda chamada (revogar no site corta o acesso na hora).
 */
export type Purpose = 'client' | 'code' | 'access' | 'refresh';

export class Sealer {
  private readonly key: Buffer;

  constructor(secret: string) {
    this.key = createHash('sha256').update(secret, 'utf8').digest();
  }

  seal(purpose: Purpose, payload: object): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(purpose));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, encrypted, cipher.getAuthTag()]).toString('base64url');
  }

  /** Abre o envelope; null se for de outro propósito, alterado, inválido ou vencido (campo exp, em segundos). */
  open<T extends object>(purpose: Purpose, token: string | undefined | null): T | null {
    if (!token || token.length > 8192 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
    try {
      const raw = Buffer.from(token, 'base64url');
      if (raw.length < 12 + 16 + 2) return null;
      const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
      decipher.setAAD(Buffer.from(purpose));
      decipher.setAuthTag(raw.subarray(raw.length - 16));
      const plain = Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]);
      const value = JSON.parse(plain.toString('utf8')) as T & { exp?: unknown };
      if (typeof value.exp === 'number' && value.exp < now()) return null;
      return value;
    } catch {
      return null;
    }
  }
}

export function now(): number {
  return Math.floor(Date.now() / 1000);
}

export function sha256b64url(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Lembra ids de uso único (códigos e refresh tokens já usados) até vencerem. Por instância. */
export class UsedIds {
  private readonly ids = new Map<string, number>();

  /** true se o id ainda não tinha sido usado (e marca como usado). */
  use(id: string, exp: number): boolean {
    const time = now();
    for (const [key, expiry] of this.ids) if (expiry < time) this.ids.delete(key);
    if (this.ids.has(id)) return false;
    this.ids.set(id, exp);
    return true;
  }
}
