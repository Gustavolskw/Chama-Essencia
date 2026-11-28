/** Pedidos. Alterações exigem o "version" lido, para não sobrescrever uma mudança feita no site. */
import * as z from 'zod';
import { ApiError } from '../api.js';
import {
  clean, confirmation, date, discountType, given, id, inPeriod, type Json, matches, money, normalize, payment, pick,
  today, type Toolbox,
} from './common.js';
import { batchFields, batchRequest } from './production.js';

const OPEN = ['ABERTO', 'EM_PRODUCAO', 'PRONTO'];

export const orderSummary = (o: Json) => clean({
  ...pick(o, ['id', 'number', 'orderDate', 'customer', 'status', 'dueDate', 'deliveredDate', 'candles',
    'unpricedCandles', 'subtotal', 'discount', 'total', 'late', 'saleNumber', 'version']),
  itens: (o.lines as Json[]).map(l => `${l.quantity}× ${l.productName}`
    + (l.batchNumber ? ` (pacote ${l.batchNumber})` : ' (a produzir)')),
});

export const orderDetail = (o: Json) => clean(o);

const version = z.number().int().min(0).describe('"version" retornado por ver_pedido ou listar_pedidos');

const line = z.strictObject({
  lineId: z.string().max(40).optional().describe('Obrigatório para manter um item que já existe no pedido'),
  batchId: id.nullable().optional().describe('Pacote de onde saem as velas; sem ele o item fica "a produzir"'),
  productName: z.string().max(100).optional().describe('Nome da vela (obrigatório sem pacote)'),
  note: z.string().max(300).nullable().optional(),
  quantity: z.number().int().min(1).max(10_000),
});

const orderFields = {
  orderDate: date.optional().describe('Data do pedido (padrão na criação: hoje)'),
  customer: z.string().min(1).max(100).optional(),
  contactChannel: z.enum(['WHATSAPP', 'INSTAGRAM']).nullable().optional(),
  contact: z.string().max(40).nullable().optional().describe('Número do WhatsApp ou @ do Instagram'),
  dueDate: date.nullable().optional().describe('Entrega combinada'),
  deliveredDate: date.nullable().optional().describe('Data em que foi entregue'),
  discountType: discountType.nullable().optional(),
  discountValue: money.optional(),
  note: z.string().max(1000).nullable().optional(),
};

const itemRequest = (l: Json) => pick(l, ['lineId', 'productName', 'note', 'quantity', 'batchId']);

export function orderTools(t: Toolbox) {
  const order = (orderId: string) => t.get<Json>(`/api/orders/${orderId}`);

  t.tool('listar_pedidos', {
    title: 'Pedidos',
    description: 'Pedidos com status, itens, total, desconto, atraso e "version".',
    kind: 'read',
    input: {
      status: z.enum(['ABERTO', 'EM_PRODUCAO', 'PRONTO', 'VENDIDO', 'CANCELADO']).optional(),
      openOnly: z.boolean().optional().describe('Só pedidos em aberto'),
      q: z.string().max(100).optional().describe('Nome do cliente ou contato'),
      from: date.optional(), to: date.optional(),
    },
  }, async ({ status, openOnly, q, from, to }) => (await t.get<Json[]>('/api/orders'))
    .filter(o => (!status || o.status === status) && (!openOnly || OPEN.includes(o.status))
      && (matches(o.customer, q) || matches(o.contact, q)) && inPeriod(o.orderDate, from, to))
    .map(orderSummary));

  t.tool('ver_pedido', {
    title: 'Detalhe de um pedido',
    description: 'Um pedido com itens (lineId, pacote, situação, preço, códigos das velas), histórico, o que impede '
      + 'marcar como Pronto e os próximos status possíveis.',
    kind: 'read',
    input: { id },
  }, async ({ id }) => orderDetail(await order(id)));

  t.tool('criar_pedido', {
    title: 'Registrar pedido',
    description: 'Registra um pedido. Obrigatórios: customer e lines. O preço de cada vela é o do pacote pronto (não é '
      + 'informado); desconto é no total. Pedido igual (mesmo cliente, data e itens) é recusado sem allowDuplicate.',
    kind: 'write',
    input: { ...orderFields, lines: z.array(line.omit({ lineId: true })).min(1).max(200),
      duplicatedFrom: z.number().int().optional().describe('Número do pedido copiado, se for cópia'),
      allowDuplicate: z.boolean().optional().describe('Só com confirmação do usuário') },
  }, async ({ allowDuplicate, ...fields }) => {
    if (!fields.customer) throw new ApiError(400, 'Informe: customer.');
    const body: Json = { discountValue: 0, ...fields, orderDate: fields.orderDate ?? today() };
    if (!allowDuplicate) {
      const signature = (items: Json[]) => items.map(l => `${l.quantity}|${l.batchId ?? ''}|${normalize(l.productName ?? '')}`)
        .sort().join(';');
      const all = await t.get<Json[]>('/api/orders');
      const batches = await t.get<Json[]>('/api/batches');
      // Sem nome informado, o backend usa o nome do pacote.
      const wanted = signature((body.lines as Json[]).map(l => ({ ...l,
        productName: l.productName || batches.find(b => b.id === l.batchId)?.name })));
      const same = all.find(o => o.status !== 'CANCELADO' && o.orderDate === body.orderDate
        && normalize(o.customer) === normalize(body.customer) && signature(o.lines) === wanted);
      if (same) {
        throw new ApiError(409, `Já existe o pedido nº ${same.number} deste cliente, nesta data, com os mesmos itens `
          + `(id ${same.id}). Se o usuário confirmar que é outro pedido, envie allowDuplicate=true.`);
      }
    }
    return orderDetail(await t.post('/api/orders', body));
  });

  t.tool('editar_pedido', {
    title: 'Alterar pedido em aberto',
    description: 'Altera um pedido em aberto (só os campos informados). Se enviar lines, ela SUBSTITUI a lista: inclua '
      + 'todos os itens que devem ficar, com o lineId dos que já existem.',
    kind: 'write',
    input: { id, version, ...orderFields, lines: z.array(line).min(1).max(200).optional() },
  }, async ({ id, version: seen, lines, ...changes }) => {
    const o = await order(id);
    const body = {
      ...pick(o, ['orderDate', 'customer', 'contactChannel', 'contact', 'dueDate', 'deliveredDate', 'discountType',
        'discountValue', 'note', 'duplicatedFrom']),
      ...given(changes),
      lines: lines ?? (o.lines as Json[]).map(itemRequest),
      version: seen,
    };
    return orderDetail(await t.put(`/api/orders/${id}`, body));
  });

  t.tool('mudar_status_pedido', {
    title: 'Mudar status do pedido',
    description: 'Muda entre ABERTO, EM_PRODUCAO e PRONTO. Vender e cancelar têm ferramentas próprias.',
    kind: 'write',
    input: { id, version, status: z.enum(['ABERTO', 'EM_PRODUCAO', 'PRONTO']) },
  }, async ({ id, ...body }) => orderDetail(await t.post(`/api/orders/${id}/status`, body)));

  t.tool('cancelar_pedido', {
    title: 'Cancelar pedido',
    description: 'Cancela um pedido em aberto e libera as velas reservadas. Não tem volta (dá para criar uma cópia).',
    kind: 'destructive',
    input: { id, version, reason: z.string().max(300).optional(),
      confirmadoPeloUsuario: confirmation('o pedido deve ser cancelado') },
  }, async ({ id, version: seen, reason }) => orderDetail(
    await t.post(`/api/orders/${id}/cancel`, { reason, version: seen })));

  t.tool('vender_pedido', {
    title: 'Marcar pedido como vendido',
    description: 'Só para pedido PRONTO: cria o registro de venda ligado ao pedido e TRAVA o pedido (só o estorno desfaz). '
      + 'Mostre o total e a forma de pagamento antes de confirmar.',
    kind: 'destructive',
    input: { id, version, payment, saleDate: date.optional().describe('Padrão: hoje'),
      deliveredDate: date.optional(),
      confirmadoPeloUsuario: confirmation('a venda deve ser registrada com esse total e forma de pagamento') },
  }, async ({ id, version: seen, payment: paid, saleDate, deliveredDate }) => orderDetail(
    await t.post(`/api/orders/${id}/sell`,
      { saleDate: saleDate ?? today(), payment: paid, deliveredDate, version: seen })));

  t.tool('estornar_venda_pedido', {
    title: 'Estornar venda de um pedido',
    description: 'Desfaz a venda de um pedido VENDIDO: apaga o registro de venda, devolve as velas ao estoque e o '
      + 'pedido fica CANCELADO.',
    kind: 'destructive',
    input: { id, version, reason: z.string().max(300).optional(),
      confirmadoPeloUsuario: confirmation('a venda deve ser estornada e o pedido cancelado') },
  }, async ({ id, version: seen, reason }) => orderDetail(
    await t.post(`/api/orders/${id}/reverse`, { reason, version: seen })));

  t.tool('informar_entrega_pedido', {
    title: 'Informar entrega de pedido vendido',
    description: 'Preenche a data de entrega de um pedido VENDIDO que ficou sem ela. Só pode ser feito UMA vez.',
    kind: 'destructive',
    input: { id, version, deliveredDate: date,
      confirmadoPeloUsuario: confirmation('a data está certa (não poderá ser alterada)') },
  }, async ({ id, version: seen, deliveredDate }) => orderDetail(
    await t.put(`/api/orders/${id}/delivery`, { deliveredDate, version: seen })));

  t.tool('produzir_item_pedido', {
    title: 'Produzir para um item do pedido',
    description: 'Cria um pacote Em produção para um item "a produzir" e liga o item a ele (baixa os insumos). name e '
      + 'quantity, se omitidos, vêm do item. Pacote menor que o item divide o item. Simule antes com simular_pacote.',
    kind: 'write',
    input: { id, version, lineId: z.string().min(1).max(40), ...batchFields },
  }, async ({ id, version: seen, lineId, ...fields }) => {
    const o = await order(id);
    const target = (o.lines as Json[]).find(l => l.lineId === lineId);
    if (!target) throw new ApiError(404, 'Item não encontrado no pedido. Confira o lineId com ver_pedido.');
    const batch = await batchRequest(t, { name: target.productName, quantity: target.quantity, ...given(fields) });
    const result = await t.post<Json>(`/api/orders/${id}/produce`, { lineId, version: seen, batch });
    return { pacoteCriado: { id: result.batchId, number: result.batchNumber }, pedido: orderDetail(result.order) };
  });
}
