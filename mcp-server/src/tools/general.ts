/** Contexto, cálculos (preço, orçamento e estimativa), margens, configurações e balanço. */
import * as z from 'zod';
import { ApiError } from '../api.js';
import { discountAmount, estimate, priceFor } from './calc.js';
import {
  cents, clean, confirmation, date, discountType, given, id, type Json, marginType, money, normalize, pick, today,
  type Toolbox,
} from './common.js';
import { orderSummary } from './orders.js';
import { batchSummary } from './production.js';
import { compactMaterial } from './stock.js';

const OPEN = ['ABERTO', 'EM_PRODUCAO', 'PRONTO'];

const marginFields = {
  name: z.string().min(1).max(60),
  type: marginType,
  percent: z.number().min(0).max(95).describe('Em pontos percentuais: 20 = 20%'),
  defaultSelected: z.boolean().optional().describe('Já vem marcada em pacote novo'),
  description: z.string().max(300).nullable().optional(),
};

export function generalTools(t: Toolbox) {
  const margins = () => t.get<Json[]>('/api/margins');

  t.tool('obter_contexto', {
    title: 'Situação da loja e IDs',
    description: 'Data de hoje, configurações, margens, insumos com saldo, pacotes em produção, pacotes com velas '
      + 'livres e pedidos em aberto, com os IDs. Chame antes de registrar ou alterar.',
    kind: 'read',
  }, async () => {
    const [settings, marginList, materials, batches, orders] = await Promise.all([
      t.get<Json>('/api/settings'), margins(), t.get<Json[]>('/api/materials'), t.get<Json[]>('/api/batches'),
      t.get<Json[]>('/api/orders'),
    ]);
    return {
      today: today(),
      acesso: { podeAlterar: t.info.canWrite, tokenValeAte: t.info.expiresAt },
      loja: pick(settings, ['storeName', 'defaultExtraCosts']),
      margens: marginList.map(m => clean(pick(m, ['id', 'name', 'type', 'percent', 'defaultSelected']))),
      insumos: materials.map(compactMaterial),
      pacotesEmProducao: batches.filter(b => b.status === 'EM_PRODUCAO').map(batchSummary),
      pacotesComVelasLivres: batches.filter(b => b.status === 'PRONTO' && b.available > 0).map(batchSummary),
      pedidosEmAberto: orders.filter(o => OPEN.includes(o.status)).map(orderSummary),
    };
  });

  t.tool('calcular_preco', {
    title: 'Calcular preço de venda',
    description: 'Preço = custo ÷ (1 − margens). Calcula o preço sugerido (normal e sazonal) a partir de um custo por '
      + 'vela ou de um pacote existente; com salePrice mostra o lucro e a margem real desse preço. Não grava. Para '
      + 'custear insumos reais use simular_pacote.',
    kind: 'read',
    input: {
      unitCost: money.optional().describe('Custo de produção por vela'),
      batchId: id.optional().describe('Usa o custo por vela e as margens deste pacote'),
      seasonal: z.boolean().optional(),
      marginIds: z.array(id).max(20).optional(),
      margins: z.array(z.strictObject({ name: z.string().max(60), type: marginType,
        percent: z.number().min(0).max(95) })).max(20).optional(),
      salePrice: money.optional().describe('Preço que se quer avaliar'),
    },
  }, async ({ unitCost, batchId, seasonal, marginIds, margins: custom, salePrice }) => {
    const batch = batchId ? await t.get<Json>(`/api/batches/${batchId}`) : undefined;
    const cost = unitCost ?? batch?.unitCost;
    if (cost === undefined) throw new ApiError(400, 'Informe unitCost ou batchId.');
    let chosen = custom as Json[] | undefined;
    if (!chosen) {
      if (batch && !marginIds) {
        chosen = batch.margins;
      } else {
        const registered = await margins();
        chosen = marginIds ? marginIds.map(m => t.find(registered, m, 'Margem'))
          : registered.filter(m => m.defaultSelected);
      }
    }
    return {
      margensUsadas: chosen!.map(m => pick(m, ['name', 'type', 'percent'])),
      ...priceFor(cost, chosen as never, seasonal ?? batch?.seasonal ?? false, salePrice),
    };
  });

  t.tool('calcular_orcamento', {
    title: 'Calcular orçamento',
    description: 'Total de um orçamento com desconto, sem gravar. Cada item usa o preço do pacote (batchId) ou um '
      + 'unitPrice hipotético para velas que ainda não têm pacote.',
    kind: 'read',
    input: {
      items: z.array(z.strictObject({ batchId: id.optional(), unitPrice: money.optional(),
        description: z.string().max(100).optional(), quantity: z.number().int().min(1) })).min(1).max(50),
      discountType: discountType.optional(),
      discountValue: money.optional(),
    },
  }, async ({ items, discountType: type, discountValue }) => {
    const batches = await t.get<Json[]>('/api/batches');
    const lines = items.map(i => {
      const batch = i.batchId ? t.find(batches, i.batchId, 'Pacote') : undefined;
      if (batch?.status === 'PERDA_TOTAL') throw new ApiError(400, `O pacote nº ${batch.number} teve perda total.`);
      const price = batch ? batch.salePrice : i.unitPrice;
      if (price === undefined) throw new ApiError(400, 'Cada item precisa de batchId ou unitPrice.');
      if (batch && i.unitPrice !== undefined) {
        throw new ApiError(400, 'Com batchId o preço é o do pacote; não informe unitPrice.');
      }
      return clean({
        descricao: i.description ?? batch?.name, pacote: batch?.number, quantidade: i.quantity, precoUnitario: price,
        total: cents(price * i.quantity),
        // Pacote em produção ainda pode mudar de preço até ser concluído.
        precoProvisorio: batch ? batch.status === 'EM_PRODUCAO' || undefined : true,
        velasLivres: batch?.available,
      });
    });
    const subtotal = cents(lines.reduce((s, l) => s + l.total!, 0));
    const discount = discountAmount(type, discountValue ?? 0, subtotal);
    return { itens: lines, subtotal, desconto: discount, total: cents(subtotal - discount) };
  });

  t.tool('estimar_producao', {
    title: 'Estimar produção',
    description: 'Quantas velas o estoque atual permite produzir com uma receita (a de um pacote ou informada) e o que '
      + 'falta comprar para a meta. Não grava nem baixa estoque.',
    kind: 'read',
    input: {
      batchId: id.optional().describe('Usa a receita deste pacote'),
      recipe: z.array(z.strictObject({ materialId: id, perUnit: z.number().positive() })).min(1).max(50).optional()
        .describe('Quantidade de cada insumo POR VELA'),
      goal: z.number().int().min(0).max(100_000).optional().describe('Meta de velas (padrão 10)'),
    },
  }, async ({ batchId, recipe, goal }) => {
    if (!batchId === !recipe) throw new ApiError(400, 'Informe batchId ou recipe (um dos dois).');
    const used = recipe ?? (await t.get<Json>(`/api/batches/${batchId}`)).items
      .map((i: Json) => ({ materialId: i.materialId, perUnit: i.perUnit }));
    return estimate(await t.get<Json[]>('/api/materials'), used, goal ?? 10);
  });

  t.tool('ver_balanco', {
    title: 'Balanço financeiro',
    description: 'Vendas, custo das velas vendidas, lucro, compras, caixa, perdas, estoque atual, pedidos em aberto e '
      + 'resumos por mês, cliente e pacote. Sem datas = todo o período. Valor de pedidos em aberto ainda não é '
      + 'faturamento.',
    kind: 'read',
    input: { from: date.optional(), to: date.optional(),
      includeBatches: z.boolean().optional().describe('Inclui o resumo por pacote (resposta maior)') },
  }, async ({ from, to, includeBatches }) => {
    const { batches, ...rest } = await t.get<Json>('/api/balance', { from, to });
    return clean(includeBatches ? { ...rest, batches } : rest);
  });

  t.tool('listar_margens', {
    title: 'Margens', description: 'Margens cadastradas (lucro, sazonal e adicionais).', kind: 'read',
  }, async () => clean(await margins()));

  t.tool('criar_margem', {
    title: 'Criar margem',
    description: 'Cadastra uma margem. Pacotes já criados não mudam.',
    kind: 'write',
    input: marginFields,
  }, async args => {
    if ((await margins()).some(m => normalize(m.name) === normalize(args.name))) {
      throw new ApiError(409, 'Já existe uma margem com este nome. Use editar_margem.');
    }
    return clean(await t.post('/api/margins', { defaultSelected: false, ...args }));
  });

  t.tool('editar_margem', {
    title: 'Alterar margem',
    description: 'Altera uma margem (só os campos informados). Vale para pacotes novos: os existentes guardam uma cópia.',
    kind: 'write',
    input: { id, name: marginFields.name.optional(), type: marginType.optional(),
      percent: marginFields.percent.optional(), defaultSelected: marginFields.defaultSelected,
      description: marginFields.description },
  }, async ({ id, ...changes }) => {
    const m = t.find(await margins(), id, 'Margem');
    return clean(await t.put(`/api/margins/${id}`,
      { ...pick(m, ['name', 'type', 'percent', 'defaultSelected', 'description']), ...given(changes) }));
  });

  t.tool('remover_margem', {
    title: 'Remover margem',
    description: 'Remove uma margem do cadastro. Pacotes existentes mantêm a cópia usada.',
    kind: 'destructive',
    input: { id, confirmadoPeloUsuario: confirmation('a margem deve ser removida') },
  }, async ({ id }) => {
    const m = t.find(await margins(), id, 'Margem');
    await t.del(`/api/margins/${id}`);
    return { removida: m.name };
  });

  t.tool('ver_configuracoes', {
    title: 'Configurações da loja', description: 'Nome da loja e custos adicionais padrão por vela.', kind: 'read',
  }, async () => clean(await t.get('/api/settings')));

  t.tool('editar_configuracoes', {
    title: 'Alterar configurações da loja',
    description: 'Altera o nome da loja ou os custos adicionais padrão por vela (a lista informada substitui a atual). '
      + 'Vale para pacotes novos.',
    kind: 'write',
    input: {
      storeName: z.string().min(1).max(80).optional(),
      defaultExtraCosts: z.array(z.strictObject({ description: z.string().min(1).max(60), amount: money })).max(20)
        .optional(),
    },
  }, async changes => {
    const s = await t.get<Json>('/api/settings');
    return clean(await t.put('/api/settings', { ...pick(s, ['storeName', 'defaultExtraCosts']), ...given(changes) }));
  });
}
