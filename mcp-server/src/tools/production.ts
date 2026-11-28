/** Pacotes de produção e estoque de velas prontas. */
import * as z from 'zod';
import { ApiError } from '../api.js';
import {
  clean, confirmation, date, given, id, type Json, marginType, matches, money, normalize, pick, today, type Toolbox,
} from './common.js';

export const batchSummary = (b: Json) => clean(pick(b, ['id', 'number', 'name', 'date', 'status', 'seasonal',
  'quantity', 'goodQuantity', 'losses', 'available', 'reserved', 'sold', 'unitCost', 'salePrice', 'manualPrice',
  'totalCost', 'finishedAt']));

/** Detalhe sem a divisão por lote (só interessa à tela). */
export function batchDetail(b: Json): Json {
  const { createdAt: _c, updatedAt: _u, items, ...rest } = b;
  return clean({
    ...rest,
    items: (items as Json[]).map(({ allocations: _a, ...i }) => i),
    avisos: warnings(b),
  });
}

function warnings(b: Json): string[] {
  const out: string[] = [];
  if (b.hasShortage) {
    const missing = (b.items as Json[]).filter(i => i.shortage > 0)
      .map(i => `${i.materialName}: faltam ${i.shortage} ${i.unit}`);
    out.push(`Estoque insuficiente (${missing.join('; ')}). O custo da parte que falta é estimado.`);
  }
  if (b.status !== 'PERDA_TOTAL' && b.salePrice < b.unitCost - 0.005) {
    out.push(`O preço de venda (R$ ${b.salePrice.toFixed(2)}) está abaixo do custo por vela (R$ ${b.unitCost.toFixed(2)}).`);
  }
  return out;
}

const recipeItem = z.strictObject({
  materialId: id,
  mode: z.enum(['PER_UNIT', 'TOTAL']).describe('PER_UNIT = quantidade por vela; TOTAL = do pacote todo'),
  amount: z.number().positive().describe('Na unidade do insumo'),
});

const extraCost = z.strictObject({
  description: z.string().min(1).max(60),
  amount: money.describe('Reais POR VELA'),
});

const customMargin = z.strictObject({
  marginId: id.nullable().optional(),
  name: z.string().min(1).max(60),
  type: marginType,
  percent: z.number().min(0).max(95),
});

/** Campos de um pacote. Todos opcionais aqui: cada ferramenta diz o que é obrigatório. */
export const batchFields = {
  name: z.string().min(1).max(100).optional().describe('Produto, ex.: "Vela aromática - Baunilha"'),
  date: date.optional().describe('Data do pacote (padrão na criação: hoje)'),
  quantity: z.number().int().min(1).max(100_000).optional().describe('Velas planejadas'),
  seasonal: z.boolean().optional().describe('true = usa também a margem sazonal'),
  items: z.array(recipeItem).min(1).max(50).optional().describe('Insumos consumidos; ao alterar, substitui a lista toda'),
  extraCosts: z.array(extraCost).max(20).optional()
    .describe('Custos por vela (mão de obra, gás...). Na criação, se omitido usa os padrões da loja'),
  marginIds: z.array(id).max(20).optional()
    .describe('Margens cadastradas a aplicar. Na criação, se omitido usa as marcadas como padrão'),
  margins: z.array(customMargin).max(20).optional()
    .describe('Alternativa a marginIds, para usar um percentual diferente só neste pacote'),
  salePrice: money.nullable().optional()
    .describe('Preço manual por vela (ex.: arredondar). null = usar o preço calculado'),
  note: z.string().max(1000).nullable().optional(),
};

export type BatchFields = {
  [K in keyof typeof batchFields]?: z.infer<(typeof batchFields)[K]>;
};

const asRequest = (b: Json): Json => ({
  name: b.name, date: b.date, quantity: b.quantity, seasonal: b.seasonal,
  items: (b.items as Json[]).map(i => ({ materialId: i.materialId, mode: i.mode,
    amount: i.mode === 'PER_UNIT' ? i.perUnit : i.total })),
  extraCosts: b.extraCosts, margins: b.margins, salePrice: b.manualPrice ? b.salePrice : null, note: b.note,
});

/**
 * Monta a requisição do pacote. Com {@code base} (pacote existente), muda só o informado; sem ele, completa com
 * os padrões da loja, como a tela de novo pacote.
 */
export async function batchRequest(t: Toolbox, fields: BatchFields, base?: Json): Promise<Json> {
  const { marginIds, margins, ...rest } = fields;
  let chosen: Json[] | undefined = margins;
  if (margins && marginIds) throw new ApiError(400, 'Informe marginIds ou margins, não os dois.');
  if (marginIds || (!chosen && !base)) {
    const registered = await t.get<Json[]>('/api/margins');
    const selected = marginIds
      ? marginIds.map(m => t.find(registered, m, 'Margem'))
      : registered.filter(m => m.defaultSelected);
    chosen = selected.map(m => ({ marginId: m.id, name: m.name, type: m.type, percent: m.percent }));
  }
  const start: Json = base ? asRequest(base) : { date: today(), seasonal: false, salePrice: null, note: null };
  const request: Json = { ...start, ...given(rest), ...(chosen ? { margins: chosen } : {}) };
  if (!request.extraCosts) request.extraCosts = (await t.get<Json>('/api/settings')).defaultExtraCosts;
  const missing = ['name', 'quantity', 'items'].filter(k => !request[k]);
  if (missing.length) throw new ApiError(400, `Informe: ${missing.join(', ')}.`);
  return request;
}

export async function ensureNewBatch(t: Toolbox, request: Json, allowDuplicate: boolean | undefined) {
  if (allowDuplicate) return;
  const same = (await t.get<Json[]>('/api/batches')).find(b => b.date === request.date
    && b.quantity === request.quantity && normalize(b.name) === normalize(request.name));
  if (same) {
    throw new ApiError(409, `Já existe o pacote nº ${same.number} com este nome, data e quantidade (id ${same.id}). `
      + 'Se o usuário confirmar que é outro pacote, envie allowDuplicate=true.');
  }
}

export function productionTools(t: Toolbox) {
  const batch = (batchId: string) => t.get<Json>(`/api/batches/${batchId}`);

  t.tool('listar_pacotes', {
    title: 'Pacotes de produção',
    description: 'Pacotes com status (EM_PRODUCAO, PRONTO, PERDA_TOTAL), velas livres/reservadas/vendidas, custo por '
      + 'vela e preço de venda.',
    kind: 'read',
    input: { status: z.enum(['EM_PRODUCAO', 'PRONTO', 'PERDA_TOTAL']).optional(), q: z.string().max(100).optional() },
  }, async ({ status, q }) => (await t.get<Json[]>('/api/batches'))
    .filter(b => (!status || b.status === status) && matches(b.name, q)).map(batchSummary));

  t.tool('ver_pacote', {
    title: 'Detalhe de um pacote',
    description: 'Um pacote com insumos consumidos, custos, margens, preço calculado e lucro por vela.',
    kind: 'read',
    input: { id },
  }, async ({ id }) => batchDetail(await batch(id)));

  t.tool('simular_pacote', {
    title: 'Simular pacote e calcular preço',
    description: 'Calcula custo e preço de venda com os insumos reais do estoque, SEM gravar nada: mostra também o que '
      + 'falta comprar. Para pacote novo informe quantity e items (name é opcional). Com batchId, simula a alteração '
      + 'de um pacote em produção (só os campos informados mudam).',
    kind: 'read',
    input: { batchId: id.optional(), ...batchFields },
  }, async ({ batchId, ...fields }) => {
    const base = batchId ? await batch(batchId) : undefined;
    const request = await batchRequest(t, base ? fields : { name: 'Simulação', ...given(fields) }, base);
    return { simulacao: true, ...batchDetail(await t.post('/api/batches/preview', request, { batchId })) };
  });

  t.tool('criar_pacote', {
    title: 'Criar pacote de produção',
    description: 'Cria um pacote Em produção e BAIXA os insumos do estoque. Obrigatórios: name, quantity e items. '
      + 'Mostre antes a simulação (simular_pacote). Para produzir velas de um pedido, use produzir_item_pedido.',
    kind: 'write',
    input: { ...batchFields, allowDuplicate: z.boolean().optional().describe('Só com confirmação do usuário') },
  }, async ({ allowDuplicate, ...fields }) => {
    const request = await batchRequest(t, fields);
    await ensureNewBatch(t, request, allowDuplicate);
    return batchDetail(await t.post('/api/batches', request));
  });

  t.tool('editar_pacote', {
    title: 'Alterar pacote em produção',
    description: 'Altera um pacote ainda em produção (só os campos informados); o consumo de insumos é refeito. Pacote '
      + 'concluído não pode ser alterado.',
    kind: 'write',
    input: { id, ...batchFields },
  }, async ({ id, ...fields }) => batchDetail(await t.put(`/api/batches/${id}`,
    await batchRequest(t, fields, await batch(id)))));

  t.tool('previa_conclusao_pacote', {
    title: 'Prévia da conclusão',
    description: 'Mostra o que acontece se o pacote for concluído com essa quantidade de velas boas: quais pedidos '
      + 'perdem velas. Use SEMPRE antes de concluir_pacote.',
    kind: 'read',
    input: { id, goodQuantity: z.number().int().min(0).describe('Velas que saíram boas (0 = perda total)') },
  }, async ({ id, goodQuantity }) => {
    const impact = await t.get<Json>(`/api/batches/${id}/finish-preview`, { goodQuantity });
    const b = await batch(id);
    return {
      pacote: batchSummary(b), velasBoas: goodQuantity, perdas: b.quantity - goodQuantity,
      expectedReleased: impact.released,
      pedidos: (impact.orders as Json[]).map(o => ({ pedido: o.orderNumber, cliente: o.customer, reservadas: o.reserved,
        mantidas: o.kept, voltamParaAProduzir: o.reserved - o.kept })),
      atencao: 'A conclusão é definitiva: depois dela o pacote não pode ser alterado, reaberto nem removido.',
    };
  });

  t.tool('concluir_pacote', {
    title: 'Concluir pacote (definitivo)',
    description: 'DEFINITIVO. Conclui o pacote como Pronto (as velas boas entram no estoque com código) ou Perda total. '
      + 'Depois não dá para alterar, reabrir nem remover. Chame previa_conclusao_pacote antes e envie o expectedReleased '
      + 'que ela devolveu.',
    kind: 'destructive',
    input: {
      id,
      goodQuantity: z.number().int().min(0),
      totalLoss: z.boolean().optional().describe('true somente quando nenhuma vela deu certo (goodQuantity 0)'),
      date: date.optional().describe('Data da conclusão (padrão: hoje)'),
      expectedReleased: z.number().int().min(0).describe('Valor devolvido pela prévia'),
      quantidadesConferidasPeloUsuario: confirmation('conferiu as quantidades, o preço e os pedidos afetados e quer '
        + 'concluir de forma definitiva'),
    },
  }, async ({ id, goodQuantity, totalLoss, date: when, expectedReleased }) => batchDetail(
    await t.post(`/api/batches/${id}/finish`,
      { goodQuantity, totalLoss: totalLoss ?? false, date: when ?? today(), expectedReleased })));

  t.tool('remover_pacote', {
    title: 'Remover pacote em produção',
    description: 'Remove um pacote ainda em produção e sem velas reservadas; os insumos voltam ao estoque.',
    kind: 'destructive',
    input: { id, confirmadoPeloUsuario: confirmation('o pacote deve ser removido') },
  }, async ({ id }) => {
    const b = await batch(id);
    await t.del(`/api/batches/${id}`);
    return { removido: batchSummary(b), observacao: 'Os insumos voltaram ao estoque.' };
  });

  t.tool('listar_velas', {
    title: 'Estoque de velas prontas',
    description: 'Cada vela pronta com código, pacote, preço, situação (DISPONIVEL, RESERVADA, VENDIDA) e o pedido ou '
      + 'venda ligados.',
    kind: 'read',
    input: { batchId: id.optional(), status: z.enum(['DISPONIVEL', 'RESERVADA', 'VENDIDA']).optional() },
  }, async ({ batchId, status }) => {
    const list = (await t.get<Json[]>('/api/candles', { batchId })).filter(c => !status || c.status === status);
    const count = (s: string) => list.filter(c => c.status === s).length;
    return clean({ total: list.length, disponiveis: count('DISPONIVEL'), reservadas: count('RESERVADA'),
      vendidas: count('VENDIDA'), velas: list });
  });
}
