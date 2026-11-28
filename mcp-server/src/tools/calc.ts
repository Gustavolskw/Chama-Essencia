/**
 * Contas feitas sem gravar nada. Espelham o backend (Pricing e Discount) e a tela de Estimativa; os testes
 * usam os mesmos exemplos. O que é gravado continua sendo calculado só pelo backend.
 */
import { ApiError } from '../api.js';
import { cents, type Json } from './common.js';

export const MAX_TOTAL_PERCENT = 95;

export interface MarginInput { name: string; type: 'PROFIT' | 'SEASONAL' | 'ADDITIONAL'; percent: number }

export function priceFor(unitCost: number, margins: MarginInput[], seasonal: boolean, salePrice?: number) {
  const sum = (filter: (m: MarginInput) => boolean) => margins.filter(filter).reduce((s, m) => s + m.percent, 0);
  const base = sum(m => m.type !== 'SEASONAL');
  const extra = sum(m => m.type === 'SEASONAL');
  const applied = seasonal ? base + extra : base;
  if (applied > MAX_TOTAL_PERCENT) {
    throw new ApiError(400, `A soma das margens aplicadas (${cents(applied)}%) passa de ${MAX_TOTAL_PERCENT}%.`);
  }
  const price = (percent: number) => unitCost / (1 - percent / 100);
  const suggested = cents(price(applied));
  const chosen = salePrice ?? suggested;
  const profit = chosen - unitCost;
  return {
    unitCost: cents(unitCost),
    seasonal,
    basePercent: cents(base),
    seasonalPercent: cents(extra),
    appliedPercent: cents(applied),
    priceNormal: cents(price(base)),
    priceSeasonal: base + extra < 100 ? cents(price(base + extra)) : null,
    suggestedPrice: suggested,
    salePrice: cents(chosen),
    profitPerUnit: cents(profit),
    realMarginPercent: chosen > 0 ? cents((profit / chosen) * 100) : 0,
    markupPercent: unitCost > 0 ? cents((profit / unitCost) * 100) : 0,
    belowCost: cents(chosen) < cents(unitCost),
  };
}

export function discountAmount(type: 'PERCENT' | 'AMOUNT' | undefined, value: number, subtotal: number): number {
  if (value < 0) throw new ApiError(400, 'O desconto não pode ser negativo.');
  if (value === 0) return 0;
  if (!type) throw new ApiError(400, 'Informe se o desconto é em porcentagem (PERCENT) ou em reais (AMOUNT).');
  if (type === 'PERCENT' && value > 100) throw new ApiError(400, 'O desconto não pode passar de 100%.');
  const amount = cents(type === 'PERCENT' ? (subtotal * value) / 100 : value);
  if (amount > subtotal + 1e-6) throw new ApiError(400, 'O desconto não pode ser maior que o valor dos itens.');
  return amount;
}

/** Quantas velas o estoque permite produzir com a receita e o que falta comprar para a meta. */
export function estimate(materials: Json[], recipe: { materialId: string; perUnit: number }[], goal: number) {
  const lines = recipe.map(r => {
    const m = materials.find(x => x.id === r.materialId);
    if (!m) throw new ApiError(404, `Insumo ${r.materialId} não encontrado.`);
    const need = r.perUnit * goal;
    const shortage = Math.max(0, need - m.stock);
    return {
      materialId: m.id, name: m.name, unit: m.unit, perUnit: r.perUnit, stock: m.stock,
      possible: Math.floor(m.stock / r.perUnit + 1e-9),
      neededForGoal: Math.round(need * 10_000) / 10_000,
      toBuy: Math.round(shortage * 10_000) / 10_000,
      // Compra pelo preço da última compra; custo por vela pelo custo médio do estoque (como na tela).
      buyCost: cents(shortage * m.lastUnitCost),
      costPerCandle: r.perUnit * m.avgUnitCost,
    };
  });
  const limit = lines.reduce<(typeof lines)[number] | null>((min, l) => (!min || l.possible < min.possible ? l : min), null);
  return {
    goal,
    possibleNow: limit?.possible ?? 0,
    limitingMaterial: limit?.name ?? null,
    materialCostPerCandle: cents(lines.reduce((s, l) => s + l.costPerCandle, 0)),
    buyCostForGoal: cents(lines.reduce((s, l) => s + l.buyCost, 0)),
    materials: lines.map(l => ({ ...l, costPerCandle: cents(l.costPerCandle) })),
  };
}
