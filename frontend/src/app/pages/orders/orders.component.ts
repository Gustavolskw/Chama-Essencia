import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { errorMessage } from '../../core/auth.interceptor';
import { BrlPipe, DateBrPipe } from '../../core/format';
import { ORDER_STATUS, Order, OrderStatus, contactText, isOpenStatus } from '../../core/models';

type Filter = 'ABERTOS' | 'TODOS' | OrderStatus;

@Component({
  selector: 'app-orders',
  imports: [FormsModule, RouterLink, BrlPipe, DateBrPipe],
  template: `
    <div class="page-head">
      <h1>Pedidos</h1>
      <a class="btn" routerLink="/pedidos/novo">+ Novo pedido</a>
      <p class="sub">Pedidos em aberto reservam velas do estoque ou de pacotes em produção. Ao marcar como Vendido,
        o pedido vira um registro de venda.</p>
    </div>

    <div class="kpis">
      <div class="kpi"><div class="label">Pedidos em aberto</div><div class="value">{{ totals().open }}</div>
        <div class="detail">{{ totals().candles }} vela(s)</div></div>
      <div class="kpi"><div class="label">Valor previsto</div><div class="value">{{ totals().value | brl }}</div>
        <div class="detail">@if (totals().unpriced) { fora {{ totals().unpriced }} vela(s) sem preço } @else { itens com preço, menos descontos }</div></div>
      <div class="kpi"><div class="label">Prontos para vender</div><div class="value">{{ totals().ready }}</div></div>
      <div class="kpi"><div class="label">Entregas atrasadas</div>
        <div class="value" [class.neg]="totals().late > 0">{{ totals().late }}</div>
        <div class="detail">passaram da data combinada</div></div>
    </div>

    <div class="toolbar">
      <select [ngModel]="filter()" (ngModelChange)="filter.set($event)" aria-label="Filtrar por status">
        <option value="ABERTOS">Em aberto</option>
        <option value="TODOS">Todos</option>
        @for (s of statuses; track s.key) { <option [value]="s.key">{{ s.label }}</option> }
      </select>
      <input type="search" placeholder="Buscar cliente, contato ou nº" [ngModel]="search()"
             (ngModelChange)="search.set($event)" aria-label="Buscar pedido">
      <label class="check"><input type="checkbox" [ngModel]="onlyLate()" (ngModelChange)="onlyLate.set($event)"> Só atrasados</label>
    </div>

    @if (error()) { <div class="error">{{ error() }}</div> }

    @if (loading()) {
      <p class="muted">Carregando…</p>
    } @else {
      <div class="table-wrap">
        <table class="data">
          <thead>
            <tr><th>Nº</th><th>Pedido em</th><th>Cliente</th><th>Velas pedidas</th><th>Entrega</th><th>Status</th>
              <th class="r">Total</th></tr>
          </thead>
          <tbody>
            @for (o of filtered(); track o.id) {
              <tr class="clickable" [class.late]="o.late" (click)="open(o)">
                <td><a [routerLink]="['/pedidos', o.id]" (click)="$event.stopPropagation()">#{{ o.number }}</a></td>
                <td>{{ o.orderDate | dateBr }}</td>
                <td><strong>{{ o.customer }}</strong>@if (contactOf(o)) { <div class="hint">{{ contactOf(o) }}</div> }</td>
                <td>
                  <strong>{{ o.candles }}</strong>
                  @for (l of o.lines.slice(0, 3); track l.lineId) { <div class="hint">{{ l.quantity }}× {{ l.productName }}</div> }
                  @if (o.lines.length > 3) { <div class="hint">+ {{ o.lines.length - 3 }} item(ns)</div> }
                </td>
                <td>
                  @if (o.deliveredDate) {
                    Entregue {{ o.deliveredDate | dateBr }}
                    @if (o.deliveredLate) { <span class="tag warn">com atraso</span> }
                  } @else if (o.dueDate) {
                    Combinada {{ o.dueDate | dateBr }}
                    @if (o.late) { <span class="tag low">atrasado</span> }
                  } @else { <span class="muted">—</span> }
                </td>
                <td>
                  <span class="tag" [class]="'tag st-' + o.status">{{ label(o.status) }}</span>
                  @if (o.saleNumber) { <div class="hint">venda #{{ o.saleNumber }}{{ o.saleReversed ? ' (estornada)' : '' }}</div> }
                </td>
                <td class="r">
                  @if (o.unpricedCandles === o.candles) { <span class="muted">a definir</span> }
                  @else {
                    <strong>{{ o.total | brl }}</strong>
                    @if (o.unpricedCandles) { <div class="hint">parcial: {{ o.unpricedCandles }} sem preço</div> }
                  }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="7" class="empty">
                @if (orders().length) { Nenhum pedido com esse filtro. } @else { Nenhum pedido ainda. Registre o primeiro em "+ Novo pedido". }
              </td></tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
  styles: `
    .toolbar { display: flex; gap: 12px; align-items: center; margin-bottom: 10px; flex-wrap: wrap; }
    .toolbar input[type="search"], .toolbar select { max-width: 280px; }
    tr.late td:first-child { box-shadow: inset 3px 0 0 var(--danger); }
    td .tag { margin-left: 4px; }
    td > .tag:first-child { margin-left: 0; }
  `,
})
export class OrdersComponent implements OnInit {
  private api = inject(ApiService);
  private router = inject(Router);

  statuses = (Object.keys(ORDER_STATUS) as OrderStatus[]).map(key => ({ key, label: ORDER_STATUS[key] }));
  orders = signal<Order[]>([]);
  loading = signal(true);
  error = signal('');
  filter = signal<Filter>('ABERTOS');
  search = signal('');
  onlyLate = signal(false);

  totals = computed(() => {
    const open = this.orders().filter(o => isOpenStatus(o.status));
    return {
      open: open.length,
      candles: open.reduce((s, o) => s + o.candles, 0),
      value: open.reduce((s, o) => s + o.total, 0),
      unpriced: open.reduce((s, o) => s + o.unpricedCandles, 0),
      ready: open.filter(o => o.status === 'PRONTO').length,
      late: this.orders().filter(o => o.late).length,
    };
  });

  filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const f = this.filter();
    return this.orders().filter(o =>
      // "Só atrasados" olha todos os status: um pedido vendido e ainda não entregue também conta.
      (this.onlyLate() ? o.late : f === 'TODOS' || (f === 'ABERTOS' ? isOpenStatus(o.status) : o.status === f))
      && (!q || this.matches(o, q)));
  });

  /** "#12" busca só pelo número do pedido; sem "#", por cliente, contato (número, @ ou canal) ou número. */
  private matches(o: Order, q: string): boolean {
    if (q.startsWith('#')) return `#${o.number}` === q;
    return o.customer.toLowerCase().includes(q) || contactText(o).toLowerCase().includes(q) || String(o.number) === q;
  }

  contactOf(o: Order): string {
    return contactText(o);
  }

  ngOnInit(): void {
    this.api.orders().subscribe({
      next: list => { this.orders.set(list); this.loading.set(false); },
      error: err => { this.error.set(errorMessage(err)); this.loading.set(false); },
    });
  }

  label(s: OrderStatus): string {
    return ORDER_STATUS[s];
  }

  open(o: Order): void {
    this.router.navigate(['/pedidos', o.id]);
  }
}
