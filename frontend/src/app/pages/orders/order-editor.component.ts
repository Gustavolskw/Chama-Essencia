import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Observable, forkJoin, of } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { errorMessage } from '../../core/auth.interceptor';
import { BrlPipe, DateBrPipe, isoDate } from '../../core/format';
import {
  Batch, ContactChannel, DiscountType, ORDER_STATUS, Order, OrderRequest, OrderStatus, PAYMENTS, Payment,
  SITUATION, Situation, contactText, discountAmount, isOpenStatus,
} from '../../core/models';

interface LineRow {
  lineId: string | null;
  productName: string;
  /** O nome foi preenchido a partir do pacote (troca junto se o pacote mudar). */
  nameAuto: boolean;
  note: string;
  quantity: number | null;
  batchId: string;
}

type Modal = 'sell' | 'cancel' | 'reverse' | 'delivery';

const PHONE = /^[0-9()+\-\s.]+$/;
const INSTAGRAM = /^@?[A-Za-z0-9._]{1,30}$/;

@Component({
  selector: 'app-order-editor',
  imports: [FormsModule, RouterLink, BrlPipe, DateBrPipe],
  template: `
    <div class="page-head">
      <a routerLink="/pedidos" class="back">← Pedidos</a>
      <h1>
        {{ original() ? 'Pedido nº ' + original()!.number : orderId ? 'Pedido' : 'Novo pedido' }}
        @if (original(); as o) {
          <span class="tag big" [class]="'tag big st-' + o.status">{{ statusLabel(o.status) }}</span>
          @if (o.late) { <span class="tag low big">entrega atrasada</span> }
        }
      </h1>
      @if (locked()) {
        <button class="btn ghost" type="button" (click)="duplicate()">Duplicar pedido</button>
      }
    </div>

    @if (original()?.duplicatedFrom; as from) { <p class="muted dup">Cópia do pedido nº {{ from }}.</p> }
    @if (info()) { <div class="warning">{{ info() }}</div> }
    @if (error()) {
      <div class="error" role="alert">{{ error() }}
        @if (conflict()) { <button class="btn small" type="button" (click)="reload()">Recarregar pedido</button> }
      </div>
    }
    @if (saved()) { <div class="success">{{ saved() }}</div> }

    @if (loading()) {
      <p class="muted">Carregando…</p>
    } @else if (original() && locked()) {
      <!-- ===================================================== somente leitura -->
      @let o = original()!;
      <section class="card">
        @if (o.status === 'VENDIDO') {
          <div class="success">Vendido: <a routerLink="/vendas" [queryParams]="{ venda: o.saleNumber }">venda nº {{ o.saleNumber }}</a>.
            Os dados do pedido não podem mais ser alterados.</div>
        } @else {
          <div class="warning">Pedido cancelado{{ o.cancelReason ? ': ' + o.cancelReason : '' }}. As velas voltaram ao estoque.</div>
        }
        <dl class="facts">
          <div><dt>Cliente</dt><dd>{{ o.customer }}</dd></div>
          <div><dt>Contato</dt><dd>{{ contactOf(o) || '—' }}</dd></div>
          <div><dt>Pedido em</dt><dd>{{ o.orderDate | dateBr }}</dd></div>
          <div><dt>Entrega combinada</dt><dd>{{ o.dueDate | dateBr }}</dd></div>
          <div><dt>Entrega real</dt>
            <dd>{{ o.deliveredDate | dateBr }}
              @if (o.deliveredLate) { <span class="tag warn">com atraso</span> }
              @if (o.status === 'VENDIDO' && !o.deliveredDate) {
                <button class="btn small" type="button" (click)="openModal('delivery')">Informar entrega</button>
              }
            </dd></div>
          <div><dt>Observação</dt><dd>{{ o.note || '—' }}</dd></div>
        </dl>
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>Vela</th><th class="r">Qtd.</th><th>Pacote / velas</th><th>Situação</th>
              <th class="r">Preço por vela</th><th class="r">Total</th></tr></thead>
            <tbody>
              @for (l of o.lines; track l.lineId) {
                <tr>
                  <td><strong>{{ l.productName }}</strong>@if (l.note) { <div class="hint">{{ l.note }}</div> }</td>
                  <td class="r">{{ l.quantity }}</td>
                  <td>@if (l.batchNumber) { <a [routerLink]="['/producao', l.batchId]">#{{ l.batchNumber }} {{ l.batchName }}</a> } @else { — }
                    @if (l.candleCodes.length) { <div class="hint codes">{{ l.candleCodes.join(', ') }}</div> }</td>
                  <td>{{ situationLabel(l.situation) }}</td>
                  <td class="r">{{ l.unitPrice === null ? '—' : (l.unitPrice | brl) }}</td>
                  <td class="r">{{ l.unitPrice === null ? '—' : (l.total | brl) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <div class="totals">
          <span>Velas <strong>{{ o.candles }}</strong></span>
          <span>Itens <strong>{{ o.subtotal | brl }}</strong></span>
          <span>Desconto <strong>@if (o.discountType === 'PERCENT') { {{ formatPercent(o.discountValue) }} ({{ o.discount | brl }}) } @else { {{ o.discount | brl }} }</strong></span>
          <span>Total <strong class="big-value">{{ o.total | brl }}</strong></span>
        </div>
        @if (o.status === 'VENDIDO') {
          <div class="form-actions">
            <span class="hint">Errou algo? O estorno remove a venda, devolve as velas ao estoque e cancela o pedido.</span>
            <span class="spacer"></span>
            <button class="btn danger" type="button" (click)="openModal('reverse')">Estornar venda</button>
          </div>
        }
      </section>
    } @else {
      <!-- ===================================================== formulário -->
      @if (original(); as o) {
        <section class="card status-bar">
          <div class="flow" aria-label="Status do pedido">
            @for (s of openStatuses; track s) {
              <span [class.current]="o.status === s">{{ statusLabel(s) }}</span>
            }
            <span class="end">Vendido</span>
          </div>
          <div class="status-actions">
            @for (s of statusTargets(o); track s) {
              <button class="btn small" [class.ghost]="s !== 'PRONTO'" type="button" (click)="changeStatus(s)"
                      [disabled]="busy() || dirty() || (s === 'PRONTO' && o.readyBlockers.length > 0)">
                {{ s === 'PRONTO' ? 'Marcar como Pronto' : 'Mudar para ' + statusLabel(s) }}
              </button>
            }
            @if (o.status === 'PRONTO') {
              <button class="btn small sell" type="button" (click)="openModal('sell')" [disabled]="busy() || dirty()">Marcar como Vendido</button>
            }
            <button class="btn small danger" type="button" (click)="openModal('cancel')" [disabled]="busy() || dirty()">Cancelar pedido</button>
          </div>
          @if (dirty()) { <p class="hint">Salve as alterações antes de mudar o status ou produzir.</p> }
          @else if (o.status !== 'PRONTO' && o.readyBlockers.length) {
            <p class="hint">Para marcar como Pronto falta: {{ o.readyBlockers.join('; ') }}.</p>
          }
        </section>
      }

      <div class="layout">
        <form class="main" (ngSubmit)="save()">
          <section class="card">
            <h2>Cliente e entrega</h2>
            <div class="row">
              <div class="field wide">
                <label for="oc">Nome do cliente</label>
                <input id="oc" name="oc" [(ngModel)]="customer" maxlength="100" list="order-customers" autocomplete="off" required>
                <datalist id="order-customers">@for (c of customers(); track c) { <option [value]="c"></option> }</datalist>
              </div>
              <div class="field">
                <label for="och">Contato por (opcional)</label>
                <select id="och" name="och" [(ngModel)]="contactChannel">
                  <option value="">—</option>
                  <option value="WHATSAPP">WhatsApp</option>
                  <option value="INSTAGRAM">Instagram</option>
                </select>
              </div>
              <div class="field">
                <label for="op">{{ contactChannel === 'INSTAGRAM' ? '@ do Instagram' : contactChannel === 'WHATSAPP' ? 'Número do WhatsApp' : 'Número ou @' }} (opcional)</label>
                <input id="op" name="op" [ngModel]="contact" (ngModelChange)="typeContact($event)" maxlength="40"
                       [placeholder]="contactChannel === 'INSTAGRAM' ? '@perfil' : '(47) 99999-9999'" autocapitalize="off" spellcheck="false">
              </div>
            </div>
            <div class="row">
              <div class="field">
                <label for="od">Data do pedido</label>
                <input id="od" name="od" type="date" [(ngModel)]="orderDate" [max]="today" required>
              </div>
              <div class="field">
                <label for="odue">Entrega combinada (opcional)</label>
                <input id="odue" name="odue" type="date" [(ngModel)]="dueDate" [min]="orderDate">
              </div>
              <div class="field">
                <label for="odel">Entrega real (opcional)</label>
                <input id="odel" name="odel" type="date" [(ngModel)]="deliveredDate" [min]="orderDate" [max]="today">
              </div>
            </div>
          </section>

          <section class="card">
            <div class="section-head">
              <h2>Velas do pedido</h2>
              <span class="spacer"></span>
              <button class="btn small" type="button" (click)="addLine()">+ Item</button>
            </div>
            <p class="hint intro">Escolha velas prontas do estoque ou um pacote em produção (as velas ficam reservadas).
              Se a vela ainda não tem pacote, digite o nome: o item fica em aberto, sem preço.</p>

            <datalist id="product-names">@for (n of productNames(); track n) { <option [value]="n"></option> }</datalist>
            @for (l of lines; track $index; let i = $index) {
              @let b = batch(l.batchId);
              <fieldset class="line">
                <legend>Item {{ i + 1 }}
                  <span class="tag" [class]="'tag sit-' + situationOf(l)">{{ situationLabel(situationOf(l)) }}</span></legend>
                <div class="line-grid">
                  <div class="field name">
                    <label [for]="'ln' + i">Vela</label>
                    <input [id]="'ln' + i" [name]="'ln' + i" [(ngModel)]="l.productName" (ngModelChange)="l.nameAuto = false"
                           maxlength="100" list="product-names" placeholder="Ex.: Vela de lavanda" autocomplete="off">
                  </div>
                  <div class="field qty">
                    <label [for]="'lq' + i">Quantidade</label>
                    <input [id]="'lq' + i" [name]="'lq' + i" type="number" min="1" step="1" [(ngModel)]="l.quantity">
                  </div>
                  <div class="field source">
                    <label [for]="'ls' + i">De onde saem as velas</label>
                    <select [id]="'ls' + i" [name]="'ls' + i" [ngModel]="l.batchId" (ngModelChange)="chooseSource(l, $event)">
                      <option value="">Sem pacote (a produzir)</option>
                      @if (sources(i, 'PRONTO').length) {
                        <optgroup label="Velas prontas no estoque">
                          @for (s of sources(i, 'PRONTO'); track s.id) {
                            <option [value]="s.id">#{{ s.number }} {{ s.name }} · {{ freeFor(s, i) }} livre(s) · {{ s.salePrice | brl }}</option>
                          }
                        </optgroup>
                      }
                      @if (sources(i, 'EM_PRODUCAO').length) {
                        <optgroup label="Pacotes em produção">
                          @for (s of sources(i, 'EM_PRODUCAO'); track s.id) {
                            <option [value]="s.id">#{{ s.number }} {{ s.name }} · {{ freeFor(s, i) }} livre(s)</option>
                          }
                        </optgroup>
                      }
                    </select>
                  </div>
                  <div class="field price">
                    <label>Preço por vela</label>
                    <div class="fixed-value" [id]="'lp' + i">{{ effectivePrice(l) === null ? 'a definir' : (effectivePrice(l) | brl) }}</div>
                    <p class="hint">{{ effectivePrice(l) === null ? 'definido quando ficar pronta' : 'preço do pacote' }}</p>
                  </div>
                  <div class="field note">
                    <label [for]="'lo' + i">Observação (aroma, tamanho, personalização)</label>
                    <input [id]="'lo' + i" [name]="'lo' + i" [(ngModel)]="l.note" maxlength="300">
                  </div>
                </div>
                <div class="line-foot">
                  @if (savedCodes(l).length) { <span class="hint codes">Velas reservadas: {{ savedCodes(l).join(', ') }}</span> }
                  @if (b && (l.quantity ?? 0) > freeFor(b, i)) {
                    <span class="neg">O pacote #{{ b.number }} tem só {{ freeFor(b, i) }} livre(s).</span>
                    @if (freeFor(b, i) > 0) {
                      <button class="btn small" type="button" (click)="split(i)">Dividir: {{ freeFor(b, i) }} neste pacote + {{ l.quantity! - freeFor(b, i) }} em outro item</button>
                    }
                  }
                  <span class="spacer"></span>
                  @if (!l.batchId && original() && l.lineId) {
                    <button class="btn small ghost" type="button" (click)="produce(l)" [disabled]="dirty()"
                            [title]="dirty() ? 'Salve o pedido antes' : 'Abrir um pacote novo para este item'">Produzir para este item</button>
                  }
                  <button class="icon-btn del" type="button" (click)="lines.splice(i, 1)" [attr.aria-label]="'Remover item ' + (i + 1)"
                          title="Remover item">×</button>
                </div>
              </fieldset>
            } @empty {
              <p class="empty">Inclua pelo menos uma vela.</p>
            }
          </section>

          <section class="card">
            <div class="row">
              <div class="field">
                <label for="odisc">Desconto no pedido (opcional)</label>
                <div class="discount-field">
                  <select name="odtype" [(ngModel)]="discountType" aria-label="Tipo de desconto">
                    <option value="PERCENT">%</option>
                    <option value="AMOUNT">R$</option>
                  </select>
                  <input id="odisc" name="odisc" type="number" min="0" [max]="discountType === 'PERCENT' ? 100 : null" step="0.01"
                         [(ngModel)]="discount" [placeholder]="discountType === 'PERCENT' ? 'Ex.: 10' : '0,00'">
                </div>
                <p class="hint">Sobre o total; o preço das velas não muda. Segue para a venda.</p>
              </div>
              <div class="field wide">
                <label for="onote">Observação do pedido</label>
                <input id="onote" name="onote" [(ngModel)]="note" maxlength="1000">
              </div>
            </div>
            <div class="form-actions">
              <a class="btn ghost" routerLink="/pedidos">Voltar</a>
              <button class="btn" type="submit" [disabled]="busy() || (!!original() && !dirty())">
                {{ original() ? 'Salvar alterações' : 'Registrar pedido' }}
              </button>
            </div>
          </section>
        </form>

        <aside class="summary card">
          <h2>Resumo</h2>
          @let t = summary();
          @let none = t.unpriced === t.candles;
          <dl>
            <dt>Velas no pedido</dt><dd>{{ t.candles }}</dd>
            <dt>Valor das velas (preço dos pacotes)</dt><dd>{{ none ? 'a definir' : (t.subtotal | brl) }}</dd>
            <dt>Desconto{{ discountType === 'PERCENT' && t.percent ? ' (' + formatPercent(t.percent) + ')' : '' }}</dt>
            <dd>{{ discountType === 'PERCENT' && none && t.percent ? formatPercent(t.percent) : (t.discount | brl) }}</dd>
            <dt class="strong">Total do pedido{{ t.unpriced && !none ? ' (parcial)' : '' }}</dt>
            <dd class="strong big-value">{{ none ? 'a definir' : (t.total | brl) }}</dd>
          </dl>
          @if (t.unpriced) {
            <p class="hint">{{ t.unpriced }} vela(s) ainda sem preço: o valor é definido quando ficarem prontas.</p>
          }
        </aside>
      </div>
    }

    @if (original(); as o) {
      <section class="card history">
        <h2>Histórico</h2>
        <ol>
          @for (h of o.history; track $index) {
            <li><span class="muted">{{ formatDateTime(h.at) }}</span> — {{ h.note }} <span class="muted">({{ h.by }})</span></li>
          }
        </ol>
      </section>
    }

    @if (modal(); as m) {
      <div class="backdrop" (click)="closeModal()">
        <form class="card modal" (click)="$event.stopPropagation()" (ngSubmit)="confirmModal()">
          <h2>{{ modalTitle(m) }}</h2>
          @if (modalError()) { <div class="error">{{ modalError() }}</div> }
          @if (m === 'sell') {
            <p>Será criado um registro de venda para <strong>{{ original()!.customer }}</strong> no valor de
              <strong>{{ original()!.total | brl }}</strong> ({{ original()!.candles }} vela(s)).</p>
            <div class="warning small">Depois disso o pedido não pode mais ser alterado. Erros só são desfeitos pelo estorno.</div>
            <div class="row">
              <div class="field"><label for="sd">Data da venda</label>
                <input id="sd" name="sd" type="date" [(ngModel)]="sellDate" [min]="original()!.orderDate" [max]="today" required></div>
              <div class="field"><label for="sp">Forma de pagamento</label>
                <select id="sp" name="sp" [(ngModel)]="payment">
                  <option value="" disabled>Escolha…</option>
                  @for (p of payments; track p.key) { <option [value]="p.key">{{ p.label }}</option> }
                </select></div>
            </div>
            <div class="field">
              <label for="sdel">Data de entrega real (opcional)</label>
              <input id="sdel" name="sdel" type="date" [(ngModel)]="sellDelivered" [min]="original()!.orderDate" [max]="today">
              <p class="hint">Se ficar em branco, você poderá informar depois, uma única vez.</p>
            </div>
          } @else if (m === 'cancel') {
            <p>O pedido será cancelado e as velas reservadas voltam a ficar livres para outros pedidos e vendas.</p>
            <div class="field"><label for="mr">Motivo (opcional)</label>
              <input id="mr" name="mr" [(ngModel)]="reason" maxlength="300"></div>
          } @else if (m === 'reverse') {
            <p>A <strong>venda nº {{ original()!.saleNumber }}</strong> será removida (sai do Balanço), as velas voltam ao
              estoque e o pedido vira <strong>Cancelado</strong>, sem alterar os dados dele. Para corrigir, use
              "Duplicar pedido".</p>
            <div class="field"><label for="mr2">Motivo do estorno (opcional)</label>
              <input id="mr2" name="mr2" [(ngModel)]="reason" maxlength="300"></div>
          } @else {
            <div class="warning small">Esta data só pode ser informada uma vez.</div>
            <div class="field"><label for="dd">Data em que foi entregue</label>
              <input id="dd" name="dd" type="date" [(ngModel)]="deliveryDate" [min]="original()!.orderDate" [max]="today" required></div>
          }
          <div class="actions">
            <button class="btn ghost" type="button" (click)="closeModal()">Voltar</button>
            <button class="btn" [class.danger]="m === 'cancel' || m === 'reverse'" type="submit" [disabled]="busy()">{{ modalButton(m) }}</button>
          </div>
        </form>
      </div>
    }
  `,
  styles: `
    .back { text-decoration: none; color: var(--muted); flex-basis: 100%; }
    .page-head h1 { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .tag.big { font-family: var(--font); font-size: 13px; padding: 2px 12px; }
    .dup { margin: -8px 0 12px; }
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 16px; align-items: start; }
    .main { display: grid; gap: 16px; }
    .summary { position: sticky; top: 72px; }
    .row .wide { grid-column: span 2; }
    .section-head { display: flex; align-items: center; gap: 8px; }
    .section-head h2 { margin: 0; }
    .spacer { flex: 1; }
    .intro { margin-bottom: 10px; }
    .line { border: 1px solid var(--border); border-radius: 10px; padding: 8px 12px 10px; margin: 0 0 12px; }
    .line legend { font-weight: 600; padding: 0 4px; display: flex; gap: 8px; align-items: center; }
    .line-grid { display: grid; grid-template-columns: minmax(160px, 2fr) 100px minmax(200px, 2.4fr) 150px; gap: 8px 10px; }
    .line-grid .field { margin: 0; }
    .line-grid .note { grid-column: 1 / -1; }
    .line-foot { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 8px; }
    .codes { overflow-wrap: anywhere; }
    .status-bar { margin-bottom: 16px; }
    .flow { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
    .flow span { padding: 3px 12px; border-radius: 999px; border: 1px solid var(--border); color: var(--muted); font-size: 13px; }
    .flow span.current { background: var(--brand); border-color: var(--brand); color: var(--on-brand); font-weight: 600; }
    .flow span.end { border-style: dashed; }
    .status-actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .status-actions .danger { margin-left: auto; }
    dl { display: grid; grid-template-columns: 1fr auto; gap: 6px 12px; margin: 0 0 8px; }
    dt { color: var(--muted); }
    dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
    .facts { grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; margin-bottom: 14px; }
    .facts dd { text-align: left; font-weight: 600; }
    .strong { font-weight: 700; color: var(--text); }
    .big-value { font-size: 20px; color: var(--accent); }
    .totals { display: flex; flex-wrap: wrap; gap: 8px 20px; justify-content: flex-end; padding: 12px 0 4px; }
    .totals span { color: var(--muted); }
    .totals strong { color: var(--text); margin-left: 4px; }
    .small { font-size: 12px; }
    .history { margin-top: 16px; }
    .history ol { margin: 0; padding-left: 18px; display: grid; gap: 4px; }
    .error button { margin-left: 10px; }
    @media (max-width: 1000px) {
      .layout { grid-template-columns: 1fr; }
      .summary { position: static; }
      .line-grid { grid-template-columns: 1fr 100px; }
      .line-grid .source, .line-grid .price { grid-column: 1 / -1; }
    }
    @media (max-width: 600px) { .row .wide { grid-column: 1 / -1; } .status-actions .danger { margin-left: 0; } }
  `,
})
export class OrderEditorComponent implements OnInit {
  private api = inject(ApiService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly today = isoDate();
  readonly payments = PAYMENTS;
  readonly openStatuses: OrderStatus[] = ['ABERTO', 'EM_PRODUCAO', 'PRONTO'];

  orderId: string | null = null;
  original = signal<Order | null>(null);
  locked = computed(() => {
    const o = this.original();
    return !!o && !isOpenStatus(o.status);
  });
  batches = signal<Batch[]>([]);
  customers = signal<string[]>([]);
  productNames = computed(() => [...new Set(this.batches().map(b => b.name))].sort());

  customer = '';
  contactChannel: ContactChannel | '' = '';
  contact = '';
  orderDate = this.today;
  dueDate = '';
  deliveredDate = '';
  discountType: DiscountType = 'PERCENT';
  discount: number | null = null;
  note = '';
  lines: LineRow[] = [];
  private duplicatedFrom: number | null = null;
  private snapshot = '';

  loading = signal(true);
  busy = signal(false);
  error = signal('');
  conflict = signal(false);
  saved = signal('');
  info = signal('');

  modal = signal<Modal | null>(null);
  modalError = signal('');
  sellDate = this.today;
  payment: Payment | '' = '';
  sellDelivered = '';
  reason = '';
  deliveryDate = this.today;

  ngOnInit(): void {
    this.orderId = this.route.snapshot.paramMap.get('id');
    const flash = (history.state as { saved?: string } | null)?.saved;
    if (flash) this.saved.set(flash);
    this.load();
  }

  private load(): void {
    const copyId = this.route.snapshot.queryParamMap.get('duplicar');
    const source: Observable<Order | null> = this.orderId ? this.api.order(this.orderId)
      : copyId ? this.api.order(copyId) : of(null);
    forkJoin({ batches: this.api.batches(), customers: this.api.customers(), order: source }).subscribe({
      next: ({ batches, customers, order }) => {
        this.batches.set(batches);
        this.customers.set(customers);
        if (this.orderId && order) {
          this.fill(order);
        } else {
          if (order) this.fillCopy(order);
          else this.lines = [this.emptyLine()];
          // Um pedido novo só conta como "alterado" depois que algo for digitado.
          this.snapshot = JSON.stringify(this.request());
        }
        this.loading.set(false);
      },
      error: err => { this.error.set(errorMessage(err)); this.loading.set(false); },
    });
  }

  private fill(o: Order): void {
    this.original.set(o);
    this.customer = o.customer;
    this.contactChannel = o.contactChannel ?? '';
    this.contact = o.contact ?? '';
    this.orderDate = o.orderDate;
    this.dueDate = o.dueDate ?? '';
    this.deliveredDate = o.deliveredDate ?? '';
    this.discountType = o.discountType ?? 'PERCENT';
    this.discount = o.discountValue || null;
    this.note = o.note ?? '';
    this.lines = o.lines.map(l => ({
      lineId: l.lineId, productName: l.productName, nameAuto: false, note: l.note ?? '', quantity: l.quantity,
      batchId: l.batchId ?? '',
    }));
    this.snapshot = JSON.stringify(this.request());
  }

  /** "Duplicar": preenche um pedido novo; o pacote só é mantido se ainda houver velas livres. */
  private fillCopy(source: Order): void {
    this.customer = source.customer;
    this.contactChannel = source.contactChannel ?? '';
    this.contact = source.contact ?? '';
    this.discountType = source.discountType ?? 'PERCENT';
    this.discount = source.discountValue || null;
    this.note = source.note ?? '';
    this.duplicatedFrom = source.number;
    let dropped = 0;
    this.lines = [];
    for (const l of source.lines) {
      const row: LineRow = {
        lineId: null, productName: l.productName, nameAuto: false, note: l.note ?? '', quantity: l.quantity,
        batchId: '',
      };
      this.lines.push(row);
      const b = l.batchId ? this.batch(l.batchId) : undefined;
      if (b && this.freeFor(b, this.lines.length - 1) >= l.quantity) {
        row.batchId = b.id!;
      } else if (l.batchId) {
        dropped++;
      }
    }
    this.info.set(`Cópia do pedido nº ${source.number}. Confira e registre.`
      + (dropped ? ` ${dropped} item(ns) ficaram sem pacote por falta de velas livres.` : ''));
  }

  reload(): void {
    this.error.set('');
    this.conflict.set(false);
    this.modal.set(null);
    this.loading.set(true);
    this.load();
  }

  /** Chamado pela rota antes de sair, para não perder o que foi digitado. */
  canLeave(): boolean {
    return this.loading() || this.locked() || !this.dirty() || confirm('Há alterações não salvas no pedido. Sair mesmo assim?');
  }

  dirty(): boolean {
    return JSON.stringify(this.request()) !== this.snapshot;
  }

  // ------------------------------------------------------------------ itens

  private emptyLine(): LineRow {
    return { lineId: null, productName: '', nameAuto: false, note: '', quantity: 1, batchId: '' };
  }

  addLine(): void {
    this.lines.push(this.emptyLine());
  }

  batch(id: string | null): Batch | undefined {
    return id ? this.batches().find(b => b.id === id) : undefined;
  }

  isReady(batchId: string): boolean {
    return this.batch(batchId)?.status === 'PRONTO';
  }

  /** Velas livres para o item: as livres do pacote, mais as que este pedido já reserva, menos os outros itens. */
  freeFor(b: Batch, index: number): number {
    const o = this.original();
    const own = o && isOpenStatus(o.status)
      ? o.lines.filter(l => l.batchId === b.id).reduce((s, l) => s + l.quantity, 0) : 0;
    const others = this.lines.reduce((s, l, i) => s + (i !== index && l.batchId === b.id ? Number(l.quantity) || 0 : 0), 0);
    return Math.max(0, b.available + own - others);
  }

  sources(index: number, status: 'PRONTO' | 'EM_PRODUCAO'): Batch[] {
    const selected = this.lines[index]?.batchId;
    return this.batches().filter(b => b.status === status && (b.id === selected || this.freeFor(b, index) > 0));
  }

  chooseSource(l: LineRow, batchId: string): void {
    l.batchId = batchId;
    const b = this.batch(batchId);
    if (b && (!l.productName.trim() || l.nameAuto)) {
      l.productName = b.name;
      l.nameAuto = true;
    }
  }

  split(i: number): void {
    const l = this.lines[i];
    const b = this.batch(l.batchId)!;
    const free = this.freeFor(b, i);
    const rest = (l.quantity ?? 0) - free;
    l.quantity = free;
    this.lines.splice(i + 1, 0, { ...this.emptyLine(), productName: l.productName, note: l.note, quantity: rest });
  }

  private savedLine(l: LineRow) {
    return this.original()?.lines.find(x => x.lineId === l.lineId && x.batchId === (l.batchId || null));
  }

  savedCodes(l: LineRow): string[] {
    const saved = this.savedLine(l);
    return saved && saved.quantity === l.quantity ? saved.candleCodes : [];
  }

  /** O preço é sempre o do pacote concluído; antes disso não há preço. */
  effectivePrice(l: LineRow): number | null {
    const b = this.batch(l.batchId);
    return b && b.status === 'PRONTO' ? b.salePrice : null;
  }

  situationOf(l: LineRow): Situation {
    if (!l.batchId) return 'A_PRODUZIR';
    return this.isReady(l.batchId) ? 'RESERVADA' : 'EM_PRODUCAO';
  }

  summary() {
    let candles = 0;
    let unpriced = 0;
    let subtotal = 0;
    for (const l of this.lines) {
      const q = Number(l.quantity) || 0;
      const price = this.effectivePrice(l);
      candles += q;
      if (price === null) unpriced += q;
      else subtotal += Math.round(price * q * 100) / 100;
    }
    const value = Number(this.discount) || 0;
    const discount = discountAmount(this.discountType, value, subtotal);
    return {
      candles, unpriced, subtotal, discount, percent: this.discountType === 'PERCENT' ? value : 0,
      total: Math.max(0, Math.round((subtotal - discount) * 100) / 100),
    };
  }

  /** Preenche o canal pelo que foi digitado, se ainda não foi escolhido. */
  typeContact(value: string): void {
    this.contact = value;
    if (!this.contactChannel && value.trim()) {
      if (value.trim().startsWith('@')) this.contactChannel = 'INSTAGRAM';
      else if (/^[(+\d]/.test(value.trim())) this.contactChannel = 'WHATSAPP';
    }
  }

  contactOf(o: Order): string {
    return contactText(o);
  }

  formatPercent(n: number): string {
    return `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
  }

  // ------------------------------------------------------------------ gravação

  private request(): OrderRequest {
    return {
      orderDate: this.orderDate,
      customer: this.customer,
      contactChannel: this.contactChannel || null,
      contact: this.contact.trim() || null,
      dueDate: this.dueDate || null,
      deliveredDate: this.deliveredDate || null,
      discountType: Number(this.discount) ? this.discountType : null,
      discountValue: Number(this.discount) || 0,
      note: this.note.trim() || null,
      lines: this.lines.map(l => ({
        lineId: l.lineId,
        productName: l.productName.trim() || null,
        note: l.note.trim() || null,
        quantity: Number(l.quantity) || 0,
        batchId: l.batchId || null,
      })),
      version: this.original()?.version ?? null,
      duplicatedFrom: this.duplicatedFrom,
    };
  }

  /** Conferência na tela (o servidor valida tudo de novo). */
  private problem(): string | null {
    if (!this.customer.trim()) return 'Informe o nome do cliente.';
    if (!this.orderDate) return 'Informe a data do pedido.';
    if (this.orderDate > this.today) return 'A data do pedido não pode ser futura.';
    const contact = this.contact.trim();
    if (contact) {
      if (!this.contactChannel) return 'Escolha se o contato é WhatsApp ou Instagram.';
      if (this.contactChannel === 'WHATSAPP') {
        const digits = contact.replace(/\D/g, '').length;
        if (!PHONE.test(contact) || digits < 8 || digits > 15) return 'WhatsApp inválido: use números, com 8 a 15 dígitos.';
      } else if (!INSTAGRAM.test(contact)) {
        return 'Instagram inválido: informe o @ do perfil, sem espaços.';
      }
    }
    if (this.dueDate && this.dueDate < this.orderDate) return 'A entrega combinada não pode ser antes da data do pedido.';
    if (this.deliveredDate && (this.deliveredDate < this.orderDate || this.deliveredDate > this.today)) {
      return 'A entrega real deve ficar entre a data do pedido e hoje.';
    }
    if (!this.lines.length) return 'Inclua pelo menos uma vela no pedido.';
    for (const [i, l] of this.lines.entries()) {
      const q = Number(l.quantity);
      if (!Number.isInteger(q) || q < 1) return `Item ${i + 1}: informe uma quantidade inteira, a partir de 1.`;
      if (!l.batchId && !l.productName.trim()) return `Item ${i + 1}: digite o nome da vela ou escolha um pacote.`;
      const b = this.batch(l.batchId);
      if (b && q > this.freeFor(b, i)) return `Item ${i + 1}: o pacote #${b.number} tem só ${this.freeFor(b, i)} vela(s) livre(s).`;
    }
    const t = this.summary();
    const value = Number(this.discount) || 0;
    if (value < 0) return 'O desconto não pode ser negativo.';
    if (this.discountType === 'PERCENT' && value > 100) return 'O desconto não pode passar de 100%.';
    if (this.discountType === 'AMOUNT' && !t.unpriced && value > t.subtotal + 0.005) return 'O desconto não pode ser maior que o valor dos itens.';
    return null;
  }

  save(): void {
    const problem = this.problem();
    if (problem) {
      this.fail(problem);
      return;
    }
    const o = this.original();
    const req = this.request();
    this.run(o ? this.api.updateOrder(o.id, req) : this.api.createOrder(req), result => {
      if (o) {
        this.fill(result);
        this.refreshBatches();
        this.saved.set('Pedido salvo.');
      } else {
        this.snapshot = JSON.stringify(this.request());
        this.router.navigate(['/pedidos', result.id], { state: { saved: `Pedido nº ${result.number} registrado.` } });
      }
    });
  }

  changeStatus(status: OrderStatus): void {
    const o = this.original()!;
    this.run(this.api.setOrderStatus(o.id, status, o.version), result => {
      this.fill(result);
      this.saved.set(`Status alterado para ${ORDER_STATUS[result.status]}.`);
    });
  }

  statusTargets(o: Order): OrderStatus[] {
    return o.nextStatuses.filter(s => isOpenStatus(s));
  }

  produce(l: LineRow): void {
    this.router.navigate(['/producao/novo'], { queryParams: { pedido: this.original()!.id, item: l.lineId } });
  }

  duplicate(): void {
    this.router.navigate(['/pedidos/novo'], { queryParams: { duplicar: this.original()!.id } });
  }

  // ------------------------------------------------------------------ janelas de confirmação

  openModal(m: Modal): void {
    this.modalError.set('');
    this.reason = '';
    this.sellDate = this.today;
    this.payment = '';
    this.sellDelivered = this.original()?.deliveredDate ?? '';
    this.deliveryDate = this.today;
    this.modal.set(m);
  }

  closeModal(): void {
    if (!this.busy()) this.modal.set(null);
  }

  modalTitle(m: Modal): string {
    return { sell: 'Marcar como Vendido', cancel: 'Cancelar pedido', reverse: 'Estornar venda', delivery: 'Informar entrega' }[m];
  }

  modalButton(m: Modal): string {
    return { sell: 'Confirmar venda', cancel: 'Cancelar o pedido', reverse: 'Estornar', delivery: 'Salvar data' }[m];
  }

  confirmModal(): void {
    const o = this.original()!;
    const m = this.modal()!;
    let call: Observable<Order>;
    let done: string;
    if (m === 'sell') {
      if (!this.sellDate) return this.modalError.set('Informe a data da venda.');
      if (!this.payment) return this.modalError.set('Escolha a forma de pagamento.');
      call = this.api.sellOrder(o.id, {
        saleDate: this.sellDate, payment: this.payment, deliveredDate: this.sellDelivered || null, version: o.version,
      });
      done = 'Venda registrada.';
    } else if (m === 'cancel') {
      call = this.api.cancelOrder(o.id, this.reason.trim() || null, o.version);
      done = 'Pedido cancelado. As velas voltaram a ficar livres.';
    } else if (m === 'reverse') {
      call = this.api.reverseOrder(o.id, this.reason.trim() || null, o.version);
      done = 'Venda estornada. As velas voltaram ao estoque.';
    } else {
      if (!this.deliveryDate) return this.modalError.set('Informe a data da entrega.');
      call = this.api.setOrderDelivery(o.id, this.deliveryDate, o.version);
      done = 'Data de entrega registrada.';
    }
    this.busy.set(true);
    this.modalError.set('');
    call.subscribe({
      next: result => {
        this.busy.set(false);
        this.modal.set(null);
        this.fill(result);
        this.refreshBatches();
        this.error.set('');
        this.saved.set(done);
      },
      error: (err: HttpErrorResponse) => {
        this.busy.set(false);
        this.modalError.set(errorMessage(err));
        if (err.status === 409) {
          this.modal.set(null);
          this.fail(errorMessage(err), true);
        }
      },
    });
  }

  private run(call: Observable<Order>, onDone: (o: Order) => void): void {
    this.busy.set(true);
    this.error.set('');
    this.saved.set('');
    this.conflict.set(false);
    call.subscribe({
      next: result => { this.busy.set(false); this.info.set(''); onDone(result); },
      error: (err: HttpErrorResponse) => {
        this.busy.set(false);
        this.fail(errorMessage(err), err.status === 409 && !!this.original());
        // A disponibilidade pode ter mudado: atualiza as opções sem perder o que foi digitado.
        this.refreshBatches();
      },
    });
  }

  private fail(message: string, conflict = false): void {
    this.saved.set('');
    this.error.set(message);
    this.conflict.set(conflict);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  private refreshBatches(): void {
    this.api.batches().subscribe(list => this.batches.set(list));
  }

  // ------------------------------------------------------------------ textos

  statusLabel(s: OrderStatus): string {
    return ORDER_STATUS[s];
  }

  situationLabel(s: Situation): string {
    return SITUATION[s];
  }

  formatDateTime(iso: string): string {
    return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }
}
