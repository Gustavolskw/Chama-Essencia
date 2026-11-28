/** Vendas diretas e consulta das vendas geradas por pedidos. */
import * as z from 'zod';
import { ApiError } from '../api.js';
import {
  clean, confirmation, date, discountType, given, id, type Json, matches, money, normalize, payment, pick, today,
  type Toolbox,
} from './common.js';

export const sale = (s: Json) => clean(s);

const saleItem = z.strictObject({
  batchId: id.describe('Pacote PRONTO com velas livres'),
  quantity: z.number().int().min(1),
});

const saleFields = {
  date: date.optional().describe('Data da venda (padrão na criação: hoje)'),
  customer: z.string().min(1).max(100).optional().describe('Para quem foi a venda'),
  items: z.array(saleItem).min(1).max(50).optional(),
  discountType: discountType.nullable().optional(),
  discountValue: money.optional(),
  payment: payment.optional(),
  note: z.string().max(500).nullable().optional(),
};

/** Desconto atual de uma venda, no formato de entrada. */
const currentDiscount = (s: Json) => s.discountPercent != null
  ? { discountType: 'PERCENT', discountValue: s.discountPercent }
  : { discountType: s.discount > 0 ? 'AMOUNT' : null, discountValue: s.discount };

export function salesTools(t: Toolbox) {
  const sales = (query?: { from?: string; to?: string }) => t.get<Json[]>('/api/sales', query);

  t.tool('listar_vendas', {
    title: 'Vendas',
    description: 'Vendas do período (diretas e de pedidos) com itens, desconto, total, custo e lucro. Quando orderId '
      + 'vem preenchido, a venda é de um pedido e não pode ser editada (só estornada).',
    kind: 'read',
    input: { from: date.optional(), to: date.optional(), customer: z.string().max(100).optional() },
  }, async ({ from, to, customer }) => (await sales({ from, to })).filter(s => matches(s.customer, customer)).map(sale));

  t.tool('ver_venda', {
    title: 'Detalhe de uma venda', description: 'Uma venda pelo ID.', kind: 'read', input: { id },
  }, async ({ id }) => sale(t.find(await sales(), id, 'Venda')));

  t.tool('listar_clientes', {
    title: 'Clientes', description: 'Nomes de quem já comprou ou fez pedido (para escrever o nome sempre igual).',
    kind: 'read',
    input: { q: z.string().max(100).optional() },
  }, async ({ q }) => (await t.get<string[]>('/api/sales/customers')).filter(c => matches(c, q)));

  t.tool('registrar_venda', {
    title: 'Registrar venda direta',
    description: 'Venda de velas prontas sem pedido. Obrigatórios: customer, items e payment. O preço é o do pacote '
      + '(não é informado); desconto é no total. Se a venda é de um pedido, use vender_pedido. Venda igual (mesmo '
      + 'cliente, data e itens) é recusada sem allowDuplicate.',
    kind: 'write',
    input: { ...saleFields, allowDuplicate: z.boolean().optional().describe('Só com confirmação do usuário') },
  }, async ({ allowDuplicate, ...fields }) => {
    const missing = (['customer', 'items', 'payment'] as const).filter(k => !fields[k]);
    if (missing.length) throw new ApiError(400, `Informe: ${missing.join(', ')}.`);
    const body: Json = { discountValue: 0, ...fields, date: fields.date ?? today() };
    if (!allowDuplicate) {
      const signature = (items: Json[]) => {
        const totals = new Map<string, number>();
        items.forEach(i => totals.set(i.batchId, (totals.get(i.batchId) ?? 0) + i.quantity));
        return [...totals].map(([b, q]) => `${b}:${q}`).sort().join(';');
      };
      const same = (await sales({ from: body.date, to: body.date })).find(s =>
        normalize(s.customer) === normalize(body.customer) && signature(s.items) === signature(body.items));
      if (same) {
        throw new ApiError(409, `Já existe a venda nº ${same.number} deste cliente, nesta data, com os mesmos itens `
          + `(id ${same.id}). Se o usuário confirmar que é outra venda, envie allowDuplicate=true.`);
      }
    }
    return sale(await t.post('/api/sales', body));
  });

  t.tool('editar_venda', {
    title: 'Alterar venda direta',
    description: 'Altera uma venda direta (só os campos informados; items substitui a lista). Itens que continuam '
      + 'mantêm o preço registrado na venda. Vendas de pedidos não podem ser alteradas.',
    kind: 'write',
    input: { id, ...saleFields },
  }, async ({ id, ...changes }) => {
    const s = t.find(await sales(), id, 'Venda');
    const body = {
      ...pick(s, ['date', 'customer', 'payment', 'note']),
      items: (s.items as Json[]).map(i => ({ batchId: i.batchId, quantity: i.quantity })),
      ...currentDiscount(s),
      ...given(changes),
    };
    return sale(await t.put(`/api/sales/${id}`, body));
  });

  t.tool('remover_venda', {
    title: 'Remover venda direta',
    description: 'Apaga uma venda direta e devolve as velas ao estoque. Venda de pedido não é removida: use '
      + 'estornar_venda_pedido.',
    kind: 'destructive',
    input: { id, confirmadoPeloUsuario: confirmation('a venda deve ser apagada') },
  }, async ({ id }) => {
    const s = t.find(await sales(), id, 'Venda');
    await t.del(`/api/sales/${id}`);
    return { removida: clean(pick(s, ['number', 'date', 'customer', 'total', 'candles'])) };
  });
}
