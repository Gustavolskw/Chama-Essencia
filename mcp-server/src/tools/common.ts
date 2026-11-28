import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod';
import { ApiError, Backend, type Query, type TokenInfo } from '../api.js';

// ------------------------------------------------------------------------------------------------ formatos

export type Json = Record<string, any>;

/** Os ids são os do banco (24 caracteres hexadecimais). Validar impede que um "id" altere o caminho da chamada. */
export const id = z.string().regex(/^[a-fA-F0-9]{24}$/, 'ID inválido: use o id retornado pelas consultas');
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');
export const money = z.number().min(0);
export const payment = z.enum(['PIX', 'DINHEIRO', 'CARTAO_CREDITO', 'CARTAO_DEBITO', 'TRANSFERENCIA', 'OUTRO']);
export const discountType = z.enum(['PERCENT', 'AMOUNT']).describe('PERCENT = %, AMOUNT = reais');
export const marginType = z.enum(['PROFIT', 'SEASONAL', 'ADDITIONAL'])
  .describe('PROFIT = lucro; SEASONAL = só em pacote sazonal; ADDITIONAL = taxa, imposto etc.');

export const confirmation = (what: string) =>
  z.literal(true).describe(`Envie true somente depois de o usuário confirmar que ${what}`);

export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

/** Mesmo arredondamento do backend (centavos). */
export const cents = (v: number) => Math.round(v * 100) / 100;

/** Compara nomes sem diferenciar maiúsculas, acentos e espaços. */
export const normalize = (s: string) =>
  String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase();

export const matches = (value: string | null | undefined, query: string | undefined) =>
  !query || normalize(value ?? '').includes(normalize(query));

export const inPeriod = (value: string, from?: string, to?: string) => (!from || value >= from) && (!to || value <= to);

/** Só os campos informados (undefined = não mexe; null = limpa). */
export const given = (o: Json): Json => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** Remove campos vazios (menos tokens na resposta). */
export function clean<T>(value: T): T {
  if (Array.isArray(value)) return value.map(clean) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0))
      .map(([k, v]) => [k, clean(v)])) as T;
  }
  return value;
}

export const pick = (o: Json, keys: string[]): Json =>
  Object.fromEntries(keys.filter(k => k in o).map(k => [k, o[k]]));

// ------------------------------------------------------------------------------------------------ registro

export type Kind = 'read' | 'write' | 'destructive';

export interface Toolbox {
  info: TokenInfo;
  get: <T = any>(path: string, query?: Query) => Promise<T>;
  post: <T = any>(path: string, body?: unknown, query?: Query) => Promise<T>;
  put: <T = any>(path: string, body: unknown) => Promise<T>;
  del: (path: string) => Promise<void>;
  find: (list: Json[], itemId: string, what: string) => Json;
  tool: <S extends z.ZodRawShape>(name: string, spec: {
    title: string; description: string; kind: Kind; input?: S;
  }, run: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>) => void;
}

const ANNOTATIONS = {
  read: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  write: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  destructive: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
};

export function toolbox(server: McpServer, backend: Backend, token: string, info: TokenInfo): Toolbox {
  return {
    info,
    get: (path, query) => backend.request(token, 'GET', path, undefined, query),
    post: (path, body, query) => backend.request(token, 'POST', path, body ?? {}, query),
    put: (path, body) => backend.request(token, 'PUT', path, body),
    del: async path => { await backend.request(token, 'DELETE', path); },
    find(list, itemId, what) {
      const found = list.find(i => i.id === itemId);
      if (!found) throw new ApiError(404, `${what} não encontrado(a). Confira o ID nas consultas.`);
      return found;
    },
    tool(name, spec, run) {
      // Token só de consulta: as ferramentas de escrita nem aparecem (o backend também as recusa).
      if (spec.kind !== 'read' && !info.canWrite) return;
      const handler = async (args: unknown) => {
        try {
          const data = await run(args as never);
          return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
        } catch (e) {
          if (!(e instanceof ApiError)) console.error(`Ferramenta ${name}:`, e);
          const message = e instanceof ApiError ? e.message : 'Erro inesperado na ferramenta.';
          return { content: [{ type: 'text' as const, text: message }], isError: true };
        }
      };
      // strictObject: um campo que não existe (ex.: preço numa venda) é recusado em vez de ignorado em silêncio.
      server.registerTool(name, {
        title: spec.title,
        description: spec.description,
        inputSchema: z.strictObject(spec.input ?? {}),
        annotations: ANNOTATIONS[spec.kind],
      }, handler as never);
    },
  };
}
