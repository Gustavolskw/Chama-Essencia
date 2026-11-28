/** Insumos e compras (cada compra é um lote do estoque). */
import * as z from 'zod';
import { ApiError } from '../api.js';
import {
  cents, clean, confirmation, date, given, id, inPeriod, type Json, matches, money, pick, today, type Toolbox,
} from './common.js';

export const compactMaterial = (m: Json) => clean(pick(m, ['id', 'name', 'unit', 'category', 'stock', 'stockValue',
  'avgUnitCost', 'lastUnitCost', 'lastPurchaseDate', 'minStock', 'lowStock', 'note']));

const materialFields = {
  name: z.string().min(1).max(80),
  unit: z.string().min(1).max(10).describe('Unidade do estoque e do consumo: g, ml, un...'),
  category: z.string().max(40).nullable().optional(),
  minStock: money.optional().describe('Alerta de estoque baixo (0 = sem alerta)'),
  note: z.string().max(500).nullable().optional(),
};

const purchaseItem = z.strictObject({
  materialId: id,
  date: date.optional().describe('Data da compra (padrão: hoje)'),
  quantity: z.number().positive().describe('Quantidade do lote NA UNIDADE DO INSUMO'),
  totalPrice: money.describe('Valor total pago pelo lote, em reais'),
  supplier: z.string().max(80).nullable().optional(),
  note: z.string().max(500).nullable().optional(),
  allowDuplicate: z.boolean().optional().describe('Só com confirmação do usuário de que é outra compra'),
});

/** Aviso quando o preço por unidade foge muito do histórico (vírgula errada, unidade trocada). */
function priceWarning(material: Json, unitCost: number): string | undefined {
  const last = Number(material.lastUnitCost);
  if (!(last > 0) || !(unitCost >= 0)) return undefined;
  const ratio = unitCost / last;
  if (ratio > 3 || ratio < 1 / 3) {
    return `O preço por ${material.unit} (R$ ${unitCost.toFixed(4)}) é muito diferente do da última compra `
      + `(R$ ${last.toFixed(4)}). Confira a quantidade, a unidade e o valor com o usuário.`;
  }
  return undefined;
}

export function stockTools(t: Toolbox) {
  const materials = () => t.get<Json[]>('/api/materials');

  t.tool('listar_insumos', {
    title: 'Insumos e saldos',
    description: 'Insumos com unidade, saldo atual, valor em estoque, custo médio, última compra e alerta de estoque baixo.',
    kind: 'read',
    input: { q: z.string().max(80).optional().describe('Parte do nome ou da categoria'), lowStockOnly: z.boolean().optional() },
  }, async ({ q, lowStockOnly }) => (await materials())
    .filter(m => (matches(m.name, q) || matches(m.category, q)) && (!lowStockOnly || m.lowStock || m.stock <= 0))
    .map(compactMaterial));

  t.tool('ver_insumo', {
    title: 'Detalhe de um insumo',
    description: 'Um insumo com totais comprados e consumidos e todas as compras (lotes) com o que resta em cada uma.',
    kind: 'read',
    input: { id },
  }, async ({ id }) => ({
    insumo: clean(await t.get(`/api/materials/${id}`)),
    compras: clean(await t.get('/api/purchases', { materialId: id })),
  }));

  t.tool('listar_compras', {
    title: 'Compras de insumos',
    description: 'Compras (lotes), mais recentes primeiro, com custo unitário, consumido e restante.',
    kind: 'read',
    input: { materialId: id.optional(), from: date.optional(), to: date.optional() },
  }, async ({ materialId, from, to }) => clean((await t.get<Json[]>('/api/purchases', { materialId }))
    .filter(p => inPeriod(p.date, from, to))));

  t.tool('criar_insumo', {
    title: 'Cadastrar insumo',
    description: 'Cadastra um insumo (sem estoque: o saldo entra com registrar_compras). Confira antes com listar_insumos. '
      + 'Use nomes específicos (ex.: "Essência Alfazema", não apenas "Essência").',
    kind: 'write',
    input: materialFields,
  }, async args => compactMaterial(await t.post('/api/materials', { minStock: 0, ...args })));

  t.tool('editar_insumo', {
    title: 'Alterar insumo',
    description: 'Altera nome, unidade, categoria, estoque mínimo ou observação (só os campos informados). Mudar a '
      + 'unidade NÃO converte as quantidades já registradas: só corrija se o rótulo estiver errado.',
    kind: 'write',
    input: { id, name: materialFields.name.optional(), unit: materialFields.unit.optional(),
      category: materialFields.category, minStock: materialFields.minStock, note: materialFields.note },
  }, async ({ id, ...changes }) => {
    const m = await t.get<Json>(`/api/materials/${id}`);
    return compactMaterial(await t.put(`/api/materials/${id}`,
      { ...pick(m, ['name', 'unit', 'category', 'minStock', 'note']), ...given(changes) }));
  });

  t.tool('remover_insumo', {
    title: 'Remover insumo',
    description: 'Remove um insumo sem compras registradas.',
    kind: 'destructive',
    input: { id, confirmadoPeloUsuario: confirmation('o insumo deve ser removido') },
  }, async ({ id }) => {
    const m = await t.get<Json>(`/api/materials/${id}`);
    await t.del(`/api/materials/${id}`);
    return { removido: m.name };
  });

  t.tool('registrar_compras', {
    title: 'Registrar compras',
    description: 'Registra uma ou várias compras de insumos (ex.: os itens de um recibo). Cada uma vira um lote no '
      + 'estoque. Compra igual (mesmo insumo, data, quantidade e valor) é recusada sem allowDuplicate. Devolve o '
      + 'resultado de cada item.',
    kind: 'write',
    input: { compras: z.array(purchaseItem).min(1).max(50) },
  }, async ({ compras }) => {
    const known = await materials();
    const existing = await t.get<Json[]>('/api/purchases');
    const results: Json[] = [];
    for (const { allowDuplicate, ...item } of compras) {
      const body = { ...item, date: item.date ?? today() };
      const material = known.find(m => m.id === body.materialId);
      if (!material) {
        results.push({ materialId: body.materialId, resultado: 'ERRO', motivo: 'Insumo não encontrado.' });
        continue;
      }
      const echo = { insumo: material.name, quantidade: `${body.quantity} ${material.unit}`, valor: body.totalPrice,
        data: body.date };
      const same = existing.find(p => p.materialId === body.materialId && p.date === body.date
        && Math.abs(p.quantity - body.quantity) < 1e-4 && Math.abs(p.totalPrice - body.totalPrice) < 0.005);
      if (same && !allowDuplicate) {
        results.push({ ...echo, resultado: 'DUPLICADA', motivo: 'Já existe uma compra igual.', compraExistente: same.id });
        continue;
      }
      try {
        const saved = await t.post<Json>('/api/purchases', body);
        existing.push(saved);
        results.push(clean({ ...echo, resultado: 'REGISTRADA', id: saved.id, custoUnitario: saved.unitCost,
          aviso: priceWarning(material, saved.unitCost) }));
      } catch (e) {
        if (!(e instanceof ApiError) || e.status === 401 || e.status === 403) throw e;
        results.push({ ...echo, resultado: 'ERRO', motivo: e.message });
      }
    }
    const count = (r: string) => results.filter(x => x.resultado === r).length;
    return { registradas: count('REGISTRADA'), duplicadas: count('DUPLICADA'), erros: count('ERRO'),
      totalRegistrado: cents(results.filter(x => x.resultado === 'REGISTRADA').reduce((s, x) => s + x.valor, 0)),
      itens: results };
  });

  t.tool('editar_compra', {
    title: 'Corrigir compra',
    description: 'Corrige uma compra (só os campos informados). A quantidade não pode ficar abaixo do já consumido; '
      + 'mudar o preço recalcula só os pacotes em produção que usaram o lote.',
    kind: 'write',
    input: { id, materialId: id.optional(), date: date.optional(), quantity: z.number().positive().optional(),
      totalPrice: money.optional(), supplier: z.string().max(80).nullable().optional(),
      note: z.string().max(500).nullable().optional() },
  }, async ({ id, ...changes }) => {
    const p = t.find(await t.get<Json[]>('/api/purchases'), id, 'Compra');
    return clean(await t.put(`/api/purchases/${id}`,
      { ...pick(p, ['materialId', 'date', 'quantity', 'totalPrice', 'supplier', 'note']), ...given(changes) }));
  });

  t.tool('remover_compra', {
    title: 'Remover compra',
    description: 'Remove uma compra que ainda não foi usada em nenhum pacote.',
    kind: 'destructive',
    input: { id, confirmadoPeloUsuario: confirmation('a compra deve ser removida') },
  }, async ({ id }) => {
    const p = t.find(await t.get<Json[]>('/api/purchases'), id, 'Compra');
    await t.del(`/api/purchases/${id}`);
    return { removida: clean(pick(p, ['materialName', 'date', 'quantity', 'unit', 'totalPrice'])) };
  });
}
