import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { errorMessage } from '../core/auth.interceptor';
import { BrlPipe, DateBrPipe } from '../core/format';
import { CANDLE_STATUS, Candle, CandleStatus } from '../core/models';

const PAGE = 100;

/** Estoque de produtos feitos: uma linha por vela, com o rastreio até o pedido e a venda. */
@Component({
  selector: 'app-candle-stock',
  imports: [FormsModule, RouterLink, BrlPipe, DateBrPipe],
  template: `
    <p class="hint intro">Cada vela entra aqui quando o pacote de produção é marcado como <strong>Pronto</strong>.
      Reservadas estão guardadas para um pedido em aberto.</p>
    <div class="counts">
      <span class="tag cd-DISPONIVEL">{{ counts().DISPONIVEL }} disponível(is)</span>
      <span class="tag cd-RESERVADA">{{ counts().RESERVADA }} reservada(s)</span>
      <span class="tag cd-VENDIDA">{{ counts().VENDIDA }} vendida(s)</span>
    </div>
    <div class="toolbar">
      <select [ngModel]="filter()" (ngModelChange)="filter.set($event); limit.set(page)" aria-label="Situação da vela">
        <option value="LOJA">Na loja (disponíveis e reservadas)</option>
        <option value="DISPONIVEL">Disponíveis</option>
        <option value="RESERVADA">Reservadas</option>
        <option value="VENDIDA">Vendidas</option>
        <option value="TODAS">Todas</option>
      </select>
      <input type="search" placeholder="Buscar código, vela ou cliente" [ngModel]="search()"
             (ngModelChange)="search.set($event); limit.set(page)" aria-label="Buscar vela">
    </div>
    @if (error()) { <div class="error">{{ error() }}</div> }
    @if (loading()) {
      <p class="muted">Carregando…</p>
    } @else {
      <div class="table-wrap">
        <table class="data">
          <thead><tr><th>Código</th><th>Vela</th><th>Pronta em</th><th>Situação</th><th class="r">Valor no pacote</th>
            <th class="r">Vendida por</th><th>Pedido</th><th>Venda</th><th>Cliente</th></tr></thead>
          <tbody>
            @for (c of shown(); track c.code) {
              <tr>
                <td><strong>{{ c.code }}</strong></td>
                <td>{{ c.batchName }} <a class="muted" [routerLink]="['/producao', c.batchId]">(pacote #{{ c.batchNumber }})</a></td>
                <td>{{ c.finishedAt | dateBr }}</td>
                <td><span [class]="'tag cd-' + c.status">{{ label(c.status) }}</span></td>
                <td class="r">{{ c.unitPrice | brl }}</td>
                <td class="r">{{ c.soldPrice === null ? '—' : (c.soldPrice | brl) }}</td>
                <td>@if (c.orderId) { <a [routerLink]="['/pedidos', c.orderId]">#{{ c.orderNumber }}</a> } @else { — }</td>
                <td>@if (c.saleNumber) { <a routerLink="/vendas" [queryParams]="{ venda: c.saleNumber }">#{{ c.saleNumber }}</a> } @else { — }</td>
                <td class="muted">{{ c.customer ?? '—' }}</td>
              </tr>
            } @empty {
              <tr><td colspan="9" class="empty">
                @if (candles().length) { Nenhuma vela com esse filtro. }
                @else { Ainda não há velas prontas. Marque um pacote de produção como Pronto. }
              </td></tr>
            }
          </tbody>
        </table>
      </div>
      @if (filtered().length > limit()) {
        <button class="btn ghost small more" type="button" (click)="limit.set(limit() + page)">
          Mostrar mais ({{ filtered().length - limit() }} restantes)
        </button>
      }
    }
  `,
  styles: `
    .intro { margin: 0 0 10px; }
    .counts { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
    .toolbar { display: flex; gap: 12px; margin-bottom: 10px; flex-wrap: wrap; }
    .toolbar select, .toolbar input { max-width: 320px; }
    .more { margin-top: 10px; }
  `,
})
export class CandleStockComponent implements OnInit {
  private api = inject(ApiService);

  readonly page = PAGE;
  candles = signal<Candle[]>([]);
  loading = signal(true);
  error = signal('');
  filter = signal<'LOJA' | 'TODAS' | CandleStatus>('LOJA');
  search = signal('');
  limit = signal(PAGE);

  counts = computed(() => {
    const totals: Record<CandleStatus, number> = { DISPONIVEL: 0, RESERVADA: 0, VENDIDA: 0 };
    this.candles().forEach(c => totals[c.status]++);
    return totals;
  });

  filtered = computed(() => {
    const f = this.filter();
    const q = this.search().trim().toLowerCase();
    return this.candles().filter(c =>
      (f === 'TODAS' || (f === 'LOJA' ? c.status !== 'VENDIDA' : c.status === f))
      && (!q || c.code.includes(q) || c.batchName.toLowerCase().includes(q) || (c.customer ?? '').toLowerCase().includes(q)));
  });

  shown = computed(() => this.filtered().slice(0, this.limit()));

  ngOnInit(): void {
    this.api.candles().subscribe({
      next: list => { this.candles.set(list); this.loading.set(false); },
      error: err => { this.error.set(errorMessage(err)); this.loading.set(false); },
    });
  }

  label(s: CandleStatus): string {
    return CANDLE_STATUS[s];
  }
}
