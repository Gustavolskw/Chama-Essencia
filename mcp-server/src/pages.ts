import type { Response } from 'express';

export function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/**
 * Páginas HTML mínimas da autorização: sem script, CSS próprio, nada de terceiros. {@code formTarget} é o único
 * destino externo para onde o formulário pode redirecionar (o retorno já validado do cliente).
 */
export function page(res: Response, status: number, title: string, body: string, formTarget?: string): void {
  const csp = "default-src 'none'; style-src 'self'; img-src 'self' data:; "
    + `form-action 'self'${formTarget ? ` ${formTarget}` : ''}; frame-ancestors 'none'; base-uri 'none'`;
  res.status(status)
    .set('Content-Type', 'text/html; charset=utf-8')
    .set('Content-Security-Policy', csp)
    .set('X-Frame-Options', 'DENY')
    .set('Cache-Control', 'no-store')
    .set('Referrer-Policy', 'no-referrer')
    .send(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · Chama &amp; Essência</title>
<link rel="stylesheet" href="/oauth/style.css"></head><body><main class="card">
<div class="brand">Chama <span>&amp;</span> Essência</div>
${body}</main></body></html>`);
}

export const STYLE = `
:root { color-scheme: light dark; --brand: #722536; --bg: #F7F5F1; --surface: #fff; --text: #1A1A1A; --muted: #6b6b6b;
  --border: #e2ddd4; --danger: #B42318; --warn: #8a5a00; }
@media (prefers-color-scheme: dark) { :root { --brand: #b4556a; --bg: #121011; --surface: #1c191a; --text: #F7F5F1;
  --muted: #a8a2a3; --border: #3a3436; --danger: #F28B82; --warn: #e2b45c; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--text);
  font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; padding: 16px; }
.card { width: 100%; max-width: 440px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px;
  padding: 24px; box-shadow: 0 6px 24px rgba(0,0,0,.06); }
.brand { font: 600 20px/1.2 Georgia, serif; color: var(--brand); margin-bottom: 14px; }
.brand span { color: var(--muted); }
h1 { font-size: 20px; margin: 0 0 8px; }
p { margin: 0 0 12px; } .muted { color: var(--muted); font-size: 13px; }
.target { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; }
.target b { word-break: break-all; }
.warn { color: var(--warn); font-size: 13px; }
label { display: block; font-weight: 600; margin: 12px 0 6px; }
input[type=password] { width: 100%; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px;
  background: var(--bg); color: var(--text); font: inherit; }
.row { display: flex; gap: 8px; margin-top: 16px; }
button { flex: 1; padding: 10px 14px; border-radius: 8px; border: 1px solid var(--brand); background: var(--brand);
  color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
button.ghost { background: transparent; color: var(--brand); }
.error { background: color-mix(in srgb, var(--danger) 12%, transparent); color: var(--danger); padding: 10px 12px;
  border-radius: 8px; margin-bottom: 12px; }
`;
