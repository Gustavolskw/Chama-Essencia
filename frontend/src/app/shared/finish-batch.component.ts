import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Subject, Subscription, catchError, of, switchMap, tap } from 'rxjs';
import { ApiService } from '../core/api.service';
import { errorMessage } from '../core/auth.interceptor';
import { BrlPipe, isoDate, priceFor, round2 } from '../core/format';
import { Batch, FinishPreview } from '../core/models';

/**
 * Conclusão do pacote: todas boas, perdas parciais ou perda total. Mostra como ficam o custo e o preço e
 * quais pedidos perdem velas. A conclusão é definitiva.
 */
@Component({
  selector: 'app-finish-batch',
  imports: [FormsModule, RouterLink, BrlPipe],
  template: `
    <div class="backdrop" (click)="cancel.emit()">
      <form class="card modal" (click)="$event.stopPropagation()" (ngSubmit)="save()">
        <h2>Concluir pacote</h2>
        @if (error()) { <div class="error">{{ error() }}</div> }
        <p>Pacote nº {{ batch().number }} · <strong>{{ batch().name }}</strong> ({{ batch().quantity }} velas).</p>
        <div class="quick">
          <button class="btn ghost small" type="button" (click)="setGood(batch().quantity)">Todas saíram boas</button>
          <button class="btn danger small" type="button" (click)="setGood(0)">Perda total</button>
        </div>
        <div class="row">
          <div class="field">
            <label for="fq">Velas que saíram boas (de {{ batch().quantity }})</label>
            <input id="fq" name="fq" type="number" min="0" [max]="batch().quantity" step="1" [ngModel]="good" (ngModelChange)="setGood($event)" required>
          </div>
          <div class="field">
            <label for="fd">Concluído em</label>
            <input id="fd" name="fd" type="date" [(ngModel)]="date" [max]="today" required>
          </div>
        </div>

        @if (validQuantity()) {
          @if (good === 0) {
            <div class="error"><strong>Perda total:</strong> nenhuma vela entra no estoque. Os insumos já foram usados; o
              custo do pacote ({{ batch().totalCost | brl }}) fica registrado como perda no Balanço.</div>
          } @else {
            <dl class="preview">
              <dt>Velas perdidas</dt><dd>{{ batch().quantity - good! }}</dd>
              <dt>Custo por vela</dt><dd>{{ unitCost() | brl }}</dd>
              <dt>Preço de venda por vela{{ batch().manualPrice ? ' (manual)' : '' }}</dt><dd><strong>{{ salePrice() | brl }}</strong></dd>
            </dl>
            @if (good! < batch().quantity) {
              <p class="hint">O custo do pacote é dividido só pelas velas boas.</p>
            }
            @if (salePrice() < unitCost()) { <div class="warning">O preço de venda ficou abaixo do custo por vela.</div> }
          }

          @if (impact(); as i) {
            @if (i.released > 0) {
              <div class="warning impact">
                <strong>{{ i.released }} vela(s) reservada(s) em pedidos voltarão para "a produzir"</strong> (os pedidos
                mais antigos são atendidos primeiro):
                <ul>
                  @for (o of i.orders; track o.orderId) {
                    <li><a [routerLink]="['/pedidos', o.orderId]" target="_blank">Pedido nº {{ o.orderNumber }}</a>
                      ({{ o.customer }}): atendidas {{ o.kept }} de {{ o.reserved }}</li>
                  }
                </ul>
              </div>
            } @else if (i.reserved > 0) {
              <div class="success">As {{ i.reserved }} vela(s) reservada(s) em pedidos serão atendidas e receberão o preço do pacote.</div>
            }
          }
        }

        <label class="check confirm">
          <input type="checkbox" name="ok" [(ngModel)]="confirmed">
          <span>Conferi as quantidades. Sei que o pacote concluído <strong>não pode ser alterado nem excluído</strong>.</span>
        </label>
        <div class="actions">
          <button class="btn ghost" type="button" (click)="cancel.emit()">Voltar</button>
          <button class="btn" [class.danger]="good === 0" type="submit" [disabled]="!canSave()">
            {{ good === 0 ? 'Registrar perda total' : 'Concluir como Pronto' }}
          </button>
        </div>
      </form>
    </div>
  `,
  styles: `
    .quick { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
    .preview { display: grid; grid-template-columns: 1fr auto; gap: 6px 12px; margin: 0 0 8px; }
    .preview dt { color: var(--muted); }
    .preview dd { margin: 0; text-align: right; }
    .impact ul { margin: 6px 0 0; padding-left: 18px; }
    .confirm { align-items: flex-start; margin: 12px 0; display: flex; }
    .confirm input { margin-top: 3px; }
  `,
})
export class FinishBatchComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);

  batch = input.required<Batch>();
  done = output<Batch>();
  cancel = output<void>();

  readonly today = isoDate();
  good: number | null = null;
  date = this.today;
  confirmed = false;
  busy = signal(false);
  error = signal('');
  /** Efeito nos pedidos para a quantidade digitada (null enquanto consulta). */
  impact = signal<FinishPreview | null>(null);

  private quantity$ = new Subject<number | null>();
  private sub?: Subscription;

  ngOnInit(): void {
    this.sub = this.quantity$.pipe(
      tap(() => this.impact.set(null)),
      switchMap(q => q === null ? of(null) : this.api.finishPreview(this.batch().id!, q).pipe(
        catchError(err => { this.error.set(errorMessage(err)); return of(null); }),
      )),
    ).subscribe(i => this.impact.set(i));
    this.setGood(this.batch().quantity);
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  setGood(value: number | null): void {
    this.good = value;
    this.confirmed = false;
    this.error.set('');
    this.quantity$.next(this.validQuantity() ? Number(value) : null);
  }

  validQuantity(): boolean {
    const g = this.good;
    return g !== null && Number.isInteger(Number(g)) && Number(g) >= 0 && Number(g) <= this.batch().quantity;
  }

  canSave(): boolean {
    return this.validQuantity() && !!this.date && this.date <= this.today && this.confirmed && !!this.impact() && !this.busy();
  }

  unitCost(): number {
    return this.batch().totalCost / Number(this.good);
  }

  salePrice(): number {
    return this.batch().manualPrice ? this.batch().salePrice : round2(priceFor(this.unitCost(), this.batch().appliedPercent));
  }

  save(): void {
    if (!this.canSave()) return;
    this.busy.set(true);
    this.error.set('');
    const good = Number(this.good);
    this.api.finishBatch(this.batch().id!, {
      goodQuantity: good, date: this.date, totalLoss: good === 0, expectedReleased: this.impact()!.released,
    }).subscribe({
      next: b => this.done.emit(b),
      error: (err: HttpErrorResponse) => {
        this.busy.set(false);
        // As reservas mudaram enquanto a janela estava aberta: mostra o efeito atualizado para confirmar de novo.
        if (err.status === 409) this.setGood(this.good);
        this.error.set(errorMessage(err));
      },
    });
  }
}
