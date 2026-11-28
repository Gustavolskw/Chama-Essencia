import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../index.js';
import { discountAmount, estimate, priceFor } from '../tools/calc.js';

// ------------------------------------------------------------------------------------------- backend falso

const WRITE = 'ce_' + 'w'.repeat(43);
const READ = 'ce_' + 'r'.repeat(43);
const revoked = new Set<string>();
const calls: { method: string; path: string; body?: any; headers: Record<string, unknown> }[] = [];

const BATCH = '0123456789abcdef01234567';
const MATERIAL = '0123456789abcdef01234568';

function fakeBackend(): Server {
  return createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      const url = new URL(req.url!, 'http://backend');
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const token = String(req.headers['x-api-token'] ?? '');
      if (![WRITE, READ].includes(token) || revoked.has(token)) return send(401, { message: 'Token inválido.' });
      if (url.pathname === '/api/integration/token') {
        return send(200, { name: 'teste', canWrite: token === WRITE, expiresAt: '2030-01-01T00:00:00Z' });
      }
      calls.push({ method: req.method!, path: url.pathname + url.search, body: raw ? JSON.parse(raw) : undefined,
        headers: req.headers });
      if (url.pathname === '/api/materials') {
        return send(200, [{ id: MATERIAL, name: 'Cera de coco', unit: 'g', stock: 1000, avgUnitCost: 0.0339,
          lastUnitCost: 0.037, stockValue: 33.9, lowStock: false }]);
      }
      if (url.pathname === '/api/purchases' && req.method === 'GET') {
        return send(200, [{ id: BATCH, materialId: MATERIAL, date: '2026-11-11', quantity: 1000, totalPrice: 33.9 }]);
      }
      if (url.pathname === '/api/purchases') {
        const b = JSON.parse(raw);
        return send(201, { id: BATCH, ...b, unitCost: b.totalPrice / b.quantity });
      }
      if (url.pathname === '/api/batches' && req.method === 'GET') return send(200, []);
      if (url.pathname === '/api/orders' && req.method === 'GET') return send(200, []);
      if (url.pathname === '/api/settings') {
        return send(200, { storeName: 'Loja', defaultExtraCosts: [{ description: 'Mão de obra', amount: 2 }] });
      }
      if (url.pathname === '/api/margins') {
        return send(200, [{ id: BATCH, name: 'Lucro', type: 'PROFIT', percent: 20, defaultSelected: true },
          { id: MATERIAL, name: 'Cartão', type: 'ADDITIONAL', percent: 5, defaultSelected: false }]);
      }
      if (url.pathname === '/api/batches/preview') {
        return send(200, { id: null, number: 0, name: 'Simulação', status: 'EM_PRODUCAO', items: [], salePrice: 10,
          unitCost: 12, hasShortage: false });
      }
      send(404, { message: 'Não encontrado.' });
    });
  });
}

const listen = (server: Server) => new Promise<string>(resolve => {
  server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
});

// ------------------------------------------------------------------------------------------------ servidor

const CIMD = 'https://claude.ai/oauth/claude-code-client-metadata';
const downloads: string[] = [];
let base = '';
const servers: Server[] = [];

before(async () => {
  const backend = fakeBackend();
  const backendUrl = await listen(backend);
  const holder = createServer();
  base = await listen(holder);
  const app = createApp({
    port: 0, publicUrl: base, backendUrl, tokenKey: 'chave-de-teste-com-mais-de-32-caracteres!', extraRedirectUris:
      ['https://assistente.exemplo/callback'], extraClientHosts: [],
  }, async url => {
    downloads.push(url);
    if (url === CIMD) {
      return { client_id: CIMD, client_name: 'Claude Code',
        redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'] };
    }
    return { client_id: 'https://claude.ai/outro', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] };
  });
  holder.on('request', app);
  servers.push(backend, holder);
});

after(() => servers.forEach(s => { s.closeAllConnections(); s.close(); }));

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const CHATGPT = 'https://chatgpt.com/connector_platform_oauth_redirect';

const form = (path: string, data: Record<string, string>) => fetch(base + path, {
  method: 'POST', redirect: 'manual', body: new URLSearchParams(data),
});

async function register(uris: string[]) {
  const res = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: uris, client_name: 'Teste' }) });
  return { status: res.status, body: await res.json() as any };
}

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

const authParams = (clientId: string, redirect: string, challenge: string) => ({
  client_id: clientId, redirect_uri: redirect, response_type: 'code', code_challenge: challenge,
  code_challenge_method: 'S256', state: 'xyz', resource: `${base}/mcp`,
});

/** Percorre a autorização como um cliente real e devolve os tokens. */
async function connect(pat = WRITE, redirect = CLAUDE, clientId?: string) {
  const id = clientId ?? (await register([redirect])).body.client_id;
  const { verifier, challenge } = pkce();
  const res = await form('/oauth/authorize', { ...authParams(id, redirect, challenge), token: pat, action: 'allow' });
  assert.equal(res.status, 302, await res.clone().text());
  const back = new URL(res.headers.get('location')!);
  assert.equal(back.searchParams.get('iss'), base);
  assert.equal(back.searchParams.get('state'), 'xyz');
  const exchange = { grant_type: 'authorization_code', client_id: id, code: back.searchParams.get('code')!,
    redirect_uri: redirect, code_verifier: verifier };
  const token = await form('/oauth/token', exchange);
  assert.equal(token.status, 200, await token.clone().text());
  return { tokens: await token.json() as any, clientId: id, exchange };
}

async function mcpClient(bearer: string, mode: 'legacy' | { pin: string }) {
  const client = new Client({ name: 'teste', version: '1.0.0' }, { versionNegotiation: { mode } });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`),
    { requestInit: { headers: { Authorization: `Bearer ${bearer}` } } }));
  return client;
}

const text = (result: any) => result.content[0].text as string;

// --------------------------------------------------------------------------------------------------- OAuth

describe('descoberta e registro', () => {
  it('publica os metadados exigidos por Claude e ChatGPT', async () => {
    const resource = await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json() as any;
    assert.equal(resource.resource, `${base}/mcp`);
    const meta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json() as any;
    assert.equal(meta.issuer, base);
    assert.deepEqual(meta.code_challenge_methods_supported, ['S256']);
    assert.deepEqual(meta.token_endpoint_auth_methods_supported, ['none']);
    assert.equal(meta.client_id_metadata_document_supported, true);
    assert.equal(meta.authorization_response_iss_parameter_supported, true);
    assert.ok(meta.registration_endpoint);
  });

  it('exige autenticação no /mcp e aponta para os metadados', async () => {
    for (const method of ['POST', 'GET', 'DELETE']) {
      const res = await fetch(`${base}/mcp`, { method });
      assert.equal(res.status, 401, method);
      assert.match(res.headers.get('www-authenticate')!, /resource_metadata="[^"]+oauth-protected-resource"/);
    }
    const bad = await fetch(`${base}/mcp`, { method: 'POST', headers: { Authorization: 'Bearer lixo' } });
    assert.match(bad.headers.get('www-authenticate')!, /invalid_token/);
  });

  it('só registra retornos conhecidos', async () => {
    for (const uri of ['https://malicioso.exemplo/cb', 'https://claude.ai.malicioso.exemplo/api/mcp/auth_callback',
      'https://claude.ai/outra/rota', 'http://exemplo.com/cb', 'http://localhost.exemplo.com/cb',
      'https://chatgpt.com/connector/oauth/a/b', 'cursor://anysphere.cursor-mcp/oauth/callback']) {
      assert.equal((await register([uri])).status, 400, uri);
    }
    for (const uri of [CLAUDE, CHATGPT, 'https://chatgpt.com/connector/oauth/abc_123-x',
      'http://localhost:3118/callback', 'https://assistente.exemplo/callback']) {
      assert.equal((await register([uri])).status, 201, uri);
    }
    const mixed = await register(['cursor://x/cb', 'http://localhost:8787/callback']);
    assert.deepEqual(mixed.body.redirect_uris, ['http://localhost:8787/callback']);
  });

  it('não redireciona para retorno que o cliente não registrou', async () => {
    const id = (await register([CLAUDE])).body.client_id;
    const { challenge } = pkce();
    const url = `${base}/oauth/authorize?${new URLSearchParams(authParams(id, CHATGPT, challenge))}`;
    const res = await fetch(url, { redirect: 'manual' });
    assert.equal(res.status, 400);
    assert.equal(res.headers.get('location'), null);
  });

  it('mostra a tela com o destino e só permite voltar para ele', async () => {
    const id = (await register([CLAUDE])).body.client_id;
    const res = await fetch(`${base}/oauth/authorize?${new URLSearchParams(authParams(id, CLAUDE, pkce().challenge))}`);
    assert.equal(res.status, 200);
    const csp = res.headers.get('content-security-policy')!;
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /form-action 'self' https:\/\/claude\.ai;/);
    assert.match(csp, /frame-ancestors 'none'/);
    const html = await res.text();
    assert.match(html, /claude\.ai/);
    assert.doesNotMatch(html, /<script/);
  });

  it('exige PKCE S256 e recurso correto, devolvendo o erro com iss', async () => {
    const id = (await register([CLAUDE])).body.client_id;
    const ok = authParams(id, CLAUDE, pkce().challenge);
    for (const [change, error] of [[{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ resource: 'https://outro.exemplo/mcp' }, 'invalid_target']] as const) {
      const res = await fetch(`${base}/oauth/authorize?${new URLSearchParams({ ...ok, ...change })}`,
        { redirect: 'manual' });
      const back = new URL(res.headers.get('location')!);
      assert.equal(back.searchParams.get('error'), error);
      assert.equal(back.searchParams.get('iss'), base);
    }
  });

  it('recusa token errado e cancela quando o usuário desiste', async () => {
    const id = (await register([CLAUDE])).body.client_id;
    const params = authParams(id, CLAUDE, pkce().challenge);
    const wrong = await form('/oauth/authorize', { ...params, token: 'ce_' + 'z'.repeat(43), action: 'allow' });
    assert.equal(wrong.status, 400);
    assert.match(await wrong.text(), /Token inválido/);
    const denied = await form('/oauth/authorize', { ...params, action: 'deny' });
    assert.equal(new URL(denied.headers.get('location')!).searchParams.get('error'), 'access_denied');
  });
});

describe('tokens', () => {
  it('código vale uma vez e só com o PKCE e o cliente certos', async () => {
    const { exchange } = await connect();
    assert.equal((await form('/oauth/token', exchange)).status, 400);

    const id = (await register([CLAUDE])).body.client_id;
    const other = (await register([CLAUDE])).body.client_id;
    const { verifier, challenge } = pkce();
    const res = await form('/oauth/authorize', { ...authParams(id, CLAUDE, challenge), token: WRITE, action: 'allow' });
    const code = new URL(res.headers.get('location')!).searchParams.get('code')!;
    const good = { grant_type: 'authorization_code', client_id: id, code, redirect_uri: CLAUDE, code_verifier: verifier };
    for (const change of [{ code_verifier: pkce().verifier }, { client_id: other }, { redirect_uri: CHATGPT }]) {
      const bad = await form('/oauth/token', { ...good, ...change });
      assert.equal(((await bad.json()) as any).error, 'invalid_grant', JSON.stringify(change));
    }
    assert.equal((await form('/oauth/token', good)).status, 200);
  });

  it('refresh token roda a cada uso e morre quando o token pessoal é revogado', async () => {
    const { tokens, clientId } = await connect();
    const refresh = (value: string) => form('/oauth/token',
      { grant_type: 'refresh_token', client_id: clientId, refresh_token: value });
    const next = await (await refresh(tokens.refresh_token)).json() as any;
    assert.ok(next.access_token);
    assert.equal(((await (await refresh(tokens.refresh_token)).json()) as any).error, 'invalid_grant');
    // Um tipo de envelope não serve no lugar de outro.
    assert.equal((await refresh(next.access_token)).status, 400);
    const asAccess = await fetch(`${base}/mcp`,
      { method: 'POST', headers: { Authorization: `Bearer ${next.refresh_token}` } });
    assert.equal(asAccess.status, 401);

    revoked.add(WRITE);
    try {
      assert.equal(((await (await refresh(next.refresh_token)).json()) as any).error, 'invalid_grant');
      const mcp = await fetch(`${base}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${next.access_token}` } });
      assert.equal(mcp.status, 401, 'revogar corta o acesso na hora');
    } finally {
      revoked.delete(WRITE);
    }
  });

  it('aceita identidade por documento (CIMD) só de domínios conhecidos', async () => {
    const { tokens } = await connect(WRITE, 'http://localhost:51234/callback', CIMD);
    assert.ok(tokens.access_token);
    downloads.length = 0;
    for (const id of ['https://malicioso.exemplo/client.json', 'https://127.0.0.1/client.json',
      'https://claude.ai:8443/client.json', 'https://usuario@claude.ai/client.json']) {
      const res = await fetch(`${base}/oauth/authorize?${new URLSearchParams(authParams(id, CLAUDE, pkce().challenge))}`,
        { redirect: 'manual' });
      assert.equal(res.status, 400, id);
      assert.equal((await form('/oauth/token', { grant_type: 'authorization_code', client_id: id })).status, 401, id);
    }
    assert.deepEqual(downloads, [], 'nada é baixado de domínio desconhecido');
    // Documento que não declara o próprio endereço é recusado.
    const wrong = await fetch(
      `${base}/oauth/authorize?${new URLSearchParams(authParams('https://claude.ai/x.json', CLAUDE, pkce().challenge))}`,
      { redirect: 'manual' });
    assert.equal(wrong.status, 400);
  });
});

// ----------------------------------------------------------------------------------------------------- MCP

const EXPECTED = ['obter_contexto', 'calcular_preco', 'calcular_orcamento', 'estimar_producao', 'ver_balanco',
  'listar_margens', 'criar_margem', 'editar_margem', 'remover_margem', 'ver_configuracoes', 'editar_configuracoes',
  'listar_insumos', 'ver_insumo', 'listar_compras', 'criar_insumo', 'editar_insumo', 'remover_insumo',
  'registrar_compras', 'editar_compra', 'remover_compra', 'listar_pacotes', 'ver_pacote', 'simular_pacote',
  'criar_pacote', 'editar_pacote', 'previa_conclusao_pacote', 'concluir_pacote', 'remover_pacote', 'listar_velas',
  'listar_pedidos', 'ver_pedido', 'criar_pedido', 'editar_pedido', 'mudar_status_pedido', 'cancelar_pedido',
  'vender_pedido', 'estornar_venda_pedido', 'informar_entrega_pedido', 'produzir_item_pedido', 'listar_vendas',
  'ver_venda', 'listar_clientes', 'registrar_venda', 'editar_venda', 'remover_venda'].sort();

for (const mode of ['legacy', { pin: '2026-07-28' }] as const) {
  const label = mode === 'legacy' ? 'protocolo de 2025' : 'protocolo 2026-07-28';

  describe(`MCP com ${label}`, () => {
    it('lista as ferramentas, com as regras de uso', async () => {
      const client = await mcpClient((await connect()).tokens.access_token, mode);
      assert.match(client.getInstructions()!, /Concluir é DEFINITIVO/);
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map(t => t.name).sort(), EXPECTED);
      // Nada de autenticação, usuário ou convite.
      for (const tool of tools) assert.doesNotMatch(tool.name, /login|senha|usuario|convite|token|conta|perfil|cadastr/);
      for (const tool of tools) {
        assert.equal(typeof tool.annotations?.readOnlyHint, 'boolean', tool.name);
        assert.equal(tool.annotations?.openWorldHint, false, tool.name);
        if (tool.annotations?.destructiveHint) {
          const required = (tool.inputSchema as any).required as string[];
          assert.ok(required.some(r => /PeloUsuario$/.test(r)), `${tool.name} sem confirmação obrigatória`);
        }
      }
      assert.deepEqual(tools.filter(t => t.annotations?.destructiveHint).map(t => t.name).sort(), ['cancelar_pedido',
        'concluir_pacote', 'estornar_venda_pedido', 'informar_entrega_pedido', 'remover_compra', 'remover_insumo',
        'remover_margem', 'remover_pacote', 'remover_venda', 'vender_pedido']);
      await client.close();
    });

    it('token de consulta só recebe ferramentas de consulta', async () => {
      const client = await mcpClient((await connect(READ)).tokens.access_token, mode);
      const { tools } = await client.listTools();
      assert.ok(tools.length >= 19);
      assert.ok(tools.every(t => t.annotations?.readOnlyHint), 'só leitura');
      await assert.rejects(async () => {
        const r: any = await client.callTool({ name: 'registrar_venda', arguments: {} });
        if (r.isError) throw new Error(text(r));
      });
      await client.close();
    });

    it('chama o backend com o token no cabeçalho interno', async () => {
      const client = await mcpClient(WRITE, mode);
      calls.length = 0;
      const result: any = await client.callTool({ name: 'obter_contexto', arguments: {} });
      assert.ok(!result.isError, text(result));
      const data = JSON.parse(text(result));
      assert.equal(data.acesso.podeAlterar, true);
      assert.equal(data.insumos[0].unit, 'g');
      assert.ok(calls.every(c => c.headers['x-api-token'] === WRITE && !c.headers.authorization));
      await client.close();
    });
  });
}

describe('proteções das ferramentas', () => {
  const call = async (name: string, args: Record<string, unknown>) => {
    const client = await mcpClient(WRITE, 'legacy');
    try {
      const result: any = await client.callTool({ name, arguments: args });
      return { failed: !!result.isError, text: text(result) };
    } catch (e) {
      return { failed: true, text: (e as Error).message };
    } finally {
      await client.close();
    }
  };

  it('recusa preço informado numa venda em vez de ignorar', async () => {
    calls.length = 0;
    const r = await call('registrar_venda', { customer: 'Ana', payment: 'PIX',
      items: [{ batchId: BATCH, quantity: 1, unitPrice: 1 }] });
    assert.ok(r.failed, r.text);
    assert.match(r.text, /unitPrice/);
    assert.equal(calls.length, 0);
  });

  it('um ID não consegue mudar o caminho da chamada', async () => {
    calls.length = 0;
    for (const bad of ['../account', '..%2Faccount%2Ftokens', `${BATCH}/../../users`]) {
      assert.ok((await call('ver_pacote', { id: bad })).failed, bad);
    }
    assert.equal(calls.length, 0);
  });

  it('remover e concluir exigem a confirmação', async () => {
    calls.length = 0;
    assert.ok((await call('remover_venda', { id: BATCH })).failed);
    assert.ok((await call('remover_venda', { id: BATCH, confirmadoPeloUsuario: false })).failed);
    assert.ok((await call('concluir_pacote', { id: BATCH, goodQuantity: 1, expectedReleased: 0 })).failed);
    assert.equal(calls.length, 0);
  });

  it('recusa compra repetida, grava a nova e avisa preço fora do padrão', async () => {
    calls.length = 0;
    const r = await call('registrar_compras', { compras: [
      { materialId: MATERIAL, date: '2026-11-11', quantity: 1000, totalPrice: 33.9 },
      { materialId: MATERIAL, date: '2026-11-17', quantity: 90, totalPrice: 0.34 },
      { materialId: MATERIAL, date: '2026-11-17', quantity: 90, totalPrice: 0.34 },
    ] });
    const data = JSON.parse(r.text);
    assert.deepEqual(data.itens.map((i: any) => i.resultado), ['DUPLICADA', 'REGISTRADA', 'DUPLICADA']);
    assert.equal(data.itens[1].quantidade, '90 g');
    assert.match(data.itens[1].aviso, /muito diferente/);
    assert.equal(calls.filter(c => c.method === 'POST').length, 1);
  });

  it('simulação usa os padrões da loja e avisa preço abaixo do custo', async () => {
    calls.length = 0;
    const r = await call('simular_pacote', { quantity: 2, items: [{ materialId: MATERIAL, mode: 'PER_UNIT', amount: 90 }] });
    assert.ok(!r.failed, r.text);
    const sent = calls.find(c => c.path === '/api/batches/preview')!.body;
    assert.deepEqual(sent.extraCosts, [{ description: 'Mão de obra', amount: 2 }]);
    assert.deepEqual(sent.margins.map((m: any) => m.name), ['Lucro'], 'só as marcadas como padrão');
    assert.match(JSON.parse(r.text).avisos.join(), /abaixo do custo/);
  });

  it('repassa a mensagem de erro do sistema', async () => {
    const r = await call('ver_pacote', { id: BATCH });
    assert.ok(r.failed);
    assert.equal(r.text, 'Não encontrado.');
  });
});

// ------------------------------------------------------------------------------------------------- cálculos

describe('cálculos (mesmos exemplos do backend)', () => {
  const margins = [{ name: 'Lucro', type: 'PROFIT' as const, percent: 20 },
    { name: 'Sazonal', type: 'SEASONAL' as const, percent: 10 }];

  it('preço normal e sazonal', () => {
    assert.equal(priceFor(14.45, margins, false).suggestedPrice, 18.06);
    assert.equal(priceFor(14.45, margins, true).suggestedPrice, 20.64);
    const loss = priceFor(20.22, margins, false, 20);
    assert.equal(loss.belowCost, true);
    assert.equal(loss.profitPerUnit, -0.22);
    assert.throws(() => priceFor(10, [{ name: 'x', type: 'PROFIT', percent: 96 }], false), /passa de 95%/);
  });

  it('desconto no total: 2 × R$ 17,00 com 10% = R$ 30,60', () => {
    assert.equal(34 - discountAmount('PERCENT', 10, 34), 30.6);
    assert.equal(discountAmount('AMOUNT', 4, 34), 4);
    assert.throws(() => discountAmount(undefined, 1, 34), /porcentagem/);
    assert.throws(() => discountAmount('AMOUNT', 35, 34), /maior/);
  });

  it('estimativa igual à tela', () => {
    const result = estimate([{ id: 'a', name: 'Cera', unit: 'g', stock: 460, avgUnitCost: 0.0339, lastUnitCost: 0.037 },
      { id: 'b', name: 'Pavio', unit: 'un', stock: 44, avgUnitCost: 0.36, lastUnitCost: 0.36 }],
      [{ materialId: 'a', perUnit: 90 }, { materialId: 'b', perUnit: 1 }], 10);
    assert.equal(result.possibleNow, 5);
    assert.equal(result.limitingMaterial, 'Cera');
    assert.equal(result.materials[0].toBuy, 440);
    assert.equal(result.buyCostForGoal, 16.28);
  });
});
