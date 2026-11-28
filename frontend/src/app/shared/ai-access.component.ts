import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { errorMessage } from '../core/auth.interceptor';
import { AiActivity, ApiToken } from '../core/models';
import { PasswordInputComponent } from './password-input.component';

/** Meu perfil → Acesso por IA: tokens do conector (Claude, ChatGPT e outros) e o que ele alterou. */
@Component({
  selector: 'app-ai-access',
  imports: [FormsModule, PasswordInputComponent],
  template: `
    <section class="card">
      <h2>Acesso por IA (Claude, ChatGPT e outros)</h2>
      <p class="hint intro">Conecte um assistente de IA para consultar e registrar estoque, produção, pedidos e vendas
        conversando. Ele não acessa senha, usuários nem convites.</p>

      <div class="field">
        <label for="mcp-url">Endereço do conector</label>
        <div class="copy">
          <input id="mcp-url" [value]="url" readonly (focus)="select($event)">
          <button class="btn ghost small" type="button" (click)="copy(url, 'url')">{{ copied() === 'url' ? 'Copiado' : 'Copiar' }}</button>
        </div>
      </div>

      <details>
        <summary>Como conectar</summary>
        <ol>
          <li>Crie um token abaixo e copie.</li>
          <li><strong>Claude:</strong> em Configurações → Conectores, adicione um conector personalizado com o endereço
            acima. <strong>ChatGPT:</strong> em Plugins, adicione um servidor MCP personalizado com o mesmo endereço.</li>
          <li>Clique em Conectar. Na tela do Chama &amp; Essência, cole o token e autorize.</li>
        </ol>
        <p class="hint">Para desconectar, revogue o token aqui: o acesso é cortado na hora.</p>
      </details>

      @if (error()) { <div class="error">{{ error() }}</div> }

      @if (created(); as value) {
        <div class="created" role="status">
          <strong>Copie o token agora: ele não será mostrado de novo.</strong>
          <code id="new-token">{{ value }}</code>
          <div class="form-actions">
            <button class="btn small" type="button" (click)="copy(value, 'token')">{{ copied() === 'token' ? 'Copiado' : 'Copiar token' }}</button>
            <button class="btn ghost small" type="button" (click)="created.set('')">Já copiei</button>
          </div>
        </div>
      }

      <form (ngSubmit)="create()" class="new">
        <div class="field">
          <label for="tk-name">Nome</label>
          <input id="tk-name" name="tkname" [(ngModel)]="form.name" maxlength="60" placeholder="Ex.: Claude no celular">
        </div>
        <div class="field">
          <label for="tk-scope">Permissão</label>
          <select id="tk-scope" name="tkscope" [(ngModel)]="form.canWrite">
            <option [ngValue]="true">Consultar e alterar</option>
            <option [ngValue]="false">Só consultar</option>
          </select>
        </div>
        <div class="field">
          <label for="tk-days">Validade</label>
          <select id="tk-days" name="tkdays" [(ngModel)]="form.days">
            <option [ngValue]="30">30 dias</option>
            <option [ngValue]="90">90 dias</option>
            <option [ngValue]="180">180 dias</option>
            <option [ngValue]="365">1 ano</option>
          </select>
        </div>
        <div class="field">
          <label for="tk-pwd">Senha atual (confirmação)</label>
          <app-password-input inputId="tk-pwd" name="tkpwd" [(ngModel)]="form.password" autocomplete="current-password" />
        </div>
        <button class="btn" type="submit" [disabled]="saving() || !form.name.trim() || !form.password">Criar token</button>
      </form>

      @if (tokens().length) {
        <h3>Tokens</h3>
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>Nome</th><th>Permissão</th><th>Vale até</th><th>Último uso</th><th></th></tr></thead>
            <tbody>
              @for (t of tokens(); track t.id) {
                <tr [class.off]="!t.active">
                  <td><strong>{{ t.name }}</strong><br><span class="muted">{{ t.prefix }}…</span></td>
                  <td>{{ t.canWrite ? 'Consultar e alterar' : 'Só consultar' }}</td>
                  <td>{{ day(t.expiresAt) }}</td>
                  <td>{{ t.lastUsedAt ? moment(t.lastUsedAt) : 'nunca' }}</td>
                  <td class="actions">
                    @if (!t.active) {
                      <span class="tag">{{ t.revokedAt ? 'revogado' : 'vencido' }}</span>
                    } @else if (revoking() === t.id) {
                      <button class="btn danger small" type="button" (click)="revoke(t.id)">Confirmar revogação</button>
                      <button class="btn ghost small" type="button" (click)="revoking.set('')">Voltar</button>
                    } @else {
                      <button class="btn danger small" type="button" (click)="revoking.set(t.id)">Revogar</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }

      <h3>Atividade recente do assistente</h3>
      @if (activity().length) {
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>Quando</th><th>O que fez</th><th>Token</th><th></th></tr></thead>
            <tbody>
              @for (a of activity(); track $index) {
                <tr>
                  <td>{{ moment(a.at) }}</td>
                  <td>{{ a.action }}</td>
                  <td>{{ a.tokenName }}</td>
                  <td class="actions">
                    <span class="tag" [class.ok]="a.done" [class.low]="!a.done">{{ a.done ? 'feito' : 'recusado' }}</span>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <p class="muted">Nenhuma alteração feita por assistente. Consultas não aparecem aqui.</p>
      }
    </section>
  `,
  styles: `
    .intro { margin: 0 0 14px; font-size: 13px; }
    h3 { margin: 18px 0 8px; font-size: 15px; }
    .copy { display: flex; gap: 8px; align-items: center; }
    .copy input { flex: 1; min-width: 0; }
    details { margin-bottom: 14px; }
    summary { cursor: pointer; font-weight: 600; }
    details ol { margin: 8px 0; padding-left: 20px; }
    .created { display: flex; flex-direction: column; gap: 8px; padding: 12px; margin-bottom: 14px;
               border: 1px dashed var(--accent); border-radius: 8px; background: var(--accent-soft); }
    .created code { word-break: break-all; font-weight: 700; user-select: all; }
    .created .form-actions { margin: 0; }
    .new { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 0 12px; align-items: end; }
    .new .field { min-width: 0; }
    .new > button { margin-bottom: 14px; justify-self: start; }
    tr.off td { opacity: .6; }
  `,
})
export class AiAccessComponent implements OnInit {
  private api = inject(ApiService);

  readonly url = `${location.origin}/mcp`;
  tokens = signal<ApiToken[]>([]);
  activity = signal<AiActivity[]>([]);
  created = signal('');
  copied = signal('');
  revoking = signal('');
  saving = signal(false);
  error = signal('');
  form = { name: '', canWrite: true, days: 90, password: '' };

  ngOnInit(): void {
    this.load();
  }

  private load(): void {
    this.api.apiTokens().subscribe({ next: list => this.tokens.set(list), error: e => this.error.set(errorMessage(e)) });
    this.api.aiActivity().subscribe({ next: list => this.activity.set(list), error: () => this.activity.set([]) });
  }

  create(): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.api.createApiToken(this.form.name.trim(), this.form.days, this.form.canWrite, this.form.password).subscribe({
      next: token => {
        this.saving.set(false);
        this.created.set(token.token ?? '');
        this.copied.set('');
        this.form = { ...this.form, name: '', password: '' };
        this.load();
      },
      error: e => {
        this.saving.set(false);
        this.error.set(errorMessage(e));
      },
    });
  }

  revoke(id: string): void {
    this.revoking.set('');
    this.api.revokeApiToken(id).subscribe({ next: () => this.load(), error: e => this.error.set(errorMessage(e)) });
  }

  copy(value: string, what: string): void {
    // Sem permissão de área de transferência o texto continua selecionável na tela.
    navigator.clipboard?.writeText(value).then(() => this.copied.set(what), () => this.copied.set(''));
  }

  select(event: Event): void {
    (event.target as HTMLInputElement).select();
  }

  day(iso: string): string {
    return new Date(iso).toLocaleDateString('pt-BR');
  }

  moment(iso: string): string {
    return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }
}
