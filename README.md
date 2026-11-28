# Chama e Essência

Gestão de produção da loja de velas artesanais: **estoque de insumos em lotes**, **pacotes de produção** com custo
por vela e preço de venda (normal ou sazonal), **vendas**, **balanço financeiro** e **estimativa de produção**.

**Stack:** Java 21 + Spring Boot 3 (API) · Angular 19 (web) · MongoDB 7 · nginx (gateway) · Docker Compose.
Mesma arquitetura e operação do projeto Contador de Horas.

## Telas

| Tela | O que faz |
|---|---|
| **Produção** | Lista de pacotes (velas produzidas/vendidas/disponíveis, custo, preço, lucro). "Repetir" cria um pacote novo com a mesma receita. |
| **Pacote de produção** | Nome, data, nº de velas, **Normal/Sazonal**, insumos (por vela ou no pacote), custos adicionais por vela, margens, preço sugerido ou manual. Simulação ao vivo antes de salvar; "+ Nova compra" registra uma compra sem sair do pacote. Editar recalcula, só enquanto está em produção; concluído fica somente leitura. |
| **Pedidos** | Pedidos de clientes (nome, contato por WhatsApp ou Instagram, datas, velas, desconto em % ou R$), status Aberto ⇄ Em produção ⇄ Pronto → Vendido (ou Cancelado), reserva de velas, histórico, estorno e duplicação. |
| **Estoque** | Insumos com saldo, custo médio, última compra, alerta de estoque baixo; aba de compras (lotes) com quanto já foi usado de cada uma; aba **Velas prontas** com uma linha por vela (código, situação, pedido, venda, cliente). |
| **Vendas** | Vendas diretas de velas prontas (preço do pacote, desconto no total) e vendas geradas por pedidos; custo e lucro de cada venda. Vendas de pedido não são editadas, só estornadas. |
| **Balanço** | Faturamento, custo das velas vendidas, lucro bruto, compras, caixa, perdas de produção, mês a mês, por pacote e por cliente, e a posição do estoque (insumos + velas prontas). |
| **Estimativa** | Quantas velas o estoque atual permite produzir com uma receita, qual insumo limita e o que comprar para uma meta. |
| **Margens e config.** | Cadastro de margens (lucro, sazonal, personalizadas), custos adicionais padrão, usuários e códigos de convite. |
| **Ajuda / FAQ** | Fórmulas, calculadora, exemplo da planilha e perguntas frequentes. |
| **Meu perfil** | Troca de senha e de perguntas de segurança (sempre confirmando a senha atual) e **Acesso por IA** (tokens do conector e atividade). |

## Regras de cálculo

- **Custo unitário do insumo** = preço pago ÷ quantidade comprada (cada compra é um lote com seu custo).
- **Consumo FIFO**: o pacote consome os lotes do mais antigo para o mais novo e guarda de qual lote saiu cada
  quantidade. Um lote (ex.: 100 pavios) atende vários pacotes até acabar.
- **Custo por vela** = Σ(consumo de cada lote × custo do lote) ÷ nº de velas + custos adicionais por vela.
- **Preço normal** = Custo ÷ (1 − Margem) — ex.: 14 ÷ (1 − 0,20) = R$ 17,50.
- **Preço sazonal** = Custo ÷ (1 − Margem − Margem sazonal) — ex.: 14 ÷ (1 − 0,20 − 0,10) = R$ 20,00.
  - "Margem" = soma das margens não sazonais marcadas no pacote (lucro + personalizadas, ex.: taxa de cartão).
  - A soma aplicada é limitada a 95%. Implementação: `backend/.../production/Pricing.java` (testada em `PricingTest`).
  - A planilha antiga fazia `bruto × 1,10` no sazonal (markup); o sistema usa a fórmula acima.
- O pacote guarda **cópia** das margens: mudar o cadastro não altera pacotes existentes (em um pacote em produção dá
  para aplicar as margens atuais e salvar).
- Corrigir o preço de uma compra recalcula só os pacotes **em produção** que usaram o lote; pacotes concluídos mantêm
  o custo e o preço da época.
- Editar um pacote em produção devolve o consumo anterior ao estoque e consome de novo. Compra já usada não pode ser
  removida.
- **Custo das velas vendidas** = quantidade × custo por vela do pacote de origem (com o rateio das perdas).

## Pacotes, velas prontas e pedidos

**Pacote de produção:** nasce **Em produção** (os insumos já são baixados). Enquanto está em produção pode ser
alterado (inclusive o preço manual, para arredondar) ou removido, respeitando as velas reservadas. Ao **concluir**,
informa-se quantas velas saíram boas, marcando que as quantidades foram conferidas:

- **Pronto:** cada vela boa entra no **estoque de velas prontas** com um código (`5-01`) e o valor de venda do pacote.
  Com perdas parciais, o custo do pacote (insumos + custos adicionais) é dividido só pelas boas.
- **Perda total** (nenhuma boa): não entra vela; o custo do pacote aparece no Balanço como perda.
- Se faltarem velas para as reservas, os **pedidos mais antigos** são atendidos primeiro (data, depois número) e o que
  faltar volta para "a produzir", dividindo o item se preciso. A tela mostra os pedidos afetados antes de confirmar.
- Pacote concluído é **definitivo**: não é alterado, reaberto nem excluído. Só velas prontas podem ser vendidas.

**Pedido:** `Aberto ⇄ Em produção ⇄ Pronto → Vendido`; os três primeiros podem ser **Cancelados**.

- Cada item é: **sem pacote** (só o nome, sem preço), ligado a um **pacote em produção** (quantidade reservada, sem
  preço) ou com **velas prontas** reservadas. Um item pode ser dividido entre pacotes; "Produzir para este item" cria o
  pacote já ligado.
- Reservas bloqueiam venda e uso em outros pedidos; cancelar libera. Pacote em produção não é removido nem reduzido
  abaixo do reservado.
- **Preço por vela** é sempre o do pacote concluído e não é editável (antes disso o item fica sem preço). O
  **desconto é do pedido**, em % ou R$, e segue para a venda. Ex.: 2 × R$ 17,00 = R$ 34,00; com 10%, R$ 30,60. A venda
  direta segue a mesma regra; vendas antigas mantêm os valores registrados, inclusive ao serem editadas.
- **Contato** (opcional): WhatsApp ou Instagram, com o número ou o @ também opcional.
- **Pronto** exige todas as velas prontas e com preço. **Vendido** (só a partir de Pronto) pede data e pagamento, cria
  a venda ligada ao pedido e trava o pedido; a única alteração posterior é informar, uma vez, a entrega em branco.
- **Estornar** (pedido ou venda): remove a venda, devolve as velas e cancela o pedido sem mudar os dados dele.
  "Duplicar pedido" serve para refazer. Pedidos não são apagados.
- No Balanço, pedidos em aberto são previsão e não contam como faturamento.

Garantias técnicas: trava única de estoque (`InventoryLock`, vale para várias réplicas), no máximo uma venda por
pedido (índice único), versão do pedido contra edição simultânea, e conferência a cada start que corrige o status das
velas a partir das vendas e pedidos.

### Atualização de versões anteriores (conversão automática)

No primeiro start, pacotes antigos viram **Pronto**, ganham as velas no estoque e as já vendidas são ligadas às
vendas; valores e vendas não mudam. Como todo pacote concluído, eles deixam de poder ser alterados ou excluídos:
revise-os antes de atualizar e **faça um backup** (`./chama.sh backup`).

## Conector de IA (Claude, ChatGPT e outros)

Servidor MCP em `https://<domínio>/mcp`: o assistente consulta, calcula preços e registra insumos, compras,
pacotes, pedidos e vendas, com as mesmas regras das telas. O acesso é por um token pessoal criado em **Meu perfil →
Acesso por IA** (consulta ou consulta e alteração, revogável). Login, senha, usuários e convites ficam fora.
Como publicar, conectar e a lista de ferramentas: [docs/MCP.md](docs/MCP.md).

## Segurança

- Login com JWT; senhas e respostas de segurança com hash BCrypt; política de senha forte (backend
  `PasswordPolicy.java` e frontend `core/password.ts`).
- **Empresa única**: todos os usuários veem os mesmos dados e têm o mesmo acesso (não há administrador).
- **Usuário padrão `chama_e_essencia`**: criado no primeiro start (banco vazio) com a senha `DEFAULT_USER_PASSWORD` do
  `.env` (o `chama.sh` gera uma aleatória e mostra no primeiro `start`). No primeiro login o sistema só libera o perfil
  até **trocar a senha** e **cadastrar as 3 perguntas de segurança**.
- **Cadastro só com convite**: qualquer usuário gera um código (uso único, 48 h, guardado como hash) em
  *Margens e config. → Usuários*; a pessoa usa o código em "Criar conta".
- 3 perguntas de segurança no cadastro — as padrão da Microsoft ou personalizadas. *Esqueci minha senha* pede o
  usuário e as 3 respostas (sem diferenciar maiúsculas/acentos).
- Troca de senha e de perguntas só pelo perfil, confirmando a senha atual.
- 5 tentativas erradas de login/recuperação bloqueiam a conta por 15 min; o nginx limita `/api/auth/` a 10/min por IP.

## Identidade visual

- Paleta oficial: **Bordô `#722536`** (marca), **Off-white `#F7F5F1`** (fundos), **Cinza `#8B8B8B`** (detalhes),
  **Preto `#1A1A1A`** (textos). Tokens em `frontend/src/styles.css`.
- **Modo claro e escuro**: botão da vela no topo (acende no escuro, apaga no claro); a escolha fica salva no navegador
  e, sem escolha, segue o sistema. No escuro, textos/links usam um tom claro do bordô (o bordô puro some no preto);
  botões continuam bordô.
- Logo em `frontend/public/brand/` (versões clara/escura geradas a partir de `VISUAL/`). Fontes: Urbanist (marca e
  títulos) e Fira Sans (texto), via Google Fonts.
- Animações: vela com chama tremulando e fios de aroma na marca; no menu, o "pavio" acende ao passar o mouse e o item
  ativo ganha uma chama e brilho quente; brilho percorrendo a borda do topo; itens do menu no celular "acendem" em
  sequência; telas de login com fumaça de aroma, brasas e folhas. Quem ativa "reduzir movimento" no sistema não vê
  animações.

## Arquitetura

```
 Internet ──▶ nginx (gateway) ──/api──▶ backend ×N (Spring Boot) ──▶ mongo
 [Traefik]        │                         ▲ (balanceado)
                  ├── /mcp, /oauth ──▶ mcp-server (Node, sem banco)
                  └──── / ────▶ frontend (Angular estático)
```

Backend, conector, frontend e MongoDB não publicam portas; só o gateway. Banco: `chamaessencia`.

## Produção (mesmo servidor do Contador de Horas, outro DNS)

```bash
git clone <repo> chama-essencia && cd chama-essencia
chmod +x chama.sh
./chama.sh start        # cria o .env com segredos aleatórios na primeira vez
```

Atrás do Traefik (recomendado, compartilhado com o Contador de Horas):

1. DNS: registro **A** do novo domínio (ex.: `velas.seudominio.com`) para o IP da VPS.
2. No `.env`: `TRAEFIK_ENABLED=true`, `APP_DOMAIN=velas.seudominio.com` e a mesma `TRAEFIK_NETWORK` /
   `TRAEFIK_CERTRESOLVER` usados no Contador de Horas.
3. `./chama.sh start`.

Os nomes não colidem com o Contador de Horas: container `nginx-chama-essencia`, routers/serviço Traefik
`chama-essencia`, volume `<pasta>_mongo-data` e banco próprios. No modo standalone (sem Traefik) o gateway publica
`8090`/`8453` por padrão (`HTTP_PORT`/`HTTPS_PORT`) para não disputar 80/443.

| Comando | O que faz |
|---|---|
| `./chama.sh start` / `stop` / `restart` / `status` | Sobe, para, reinicia, mostra estado |
| `./chama.sh logs [nginx\|backend\|mcp-server\|frontend\|mongo]` | Logs |
| `./chama.sh update` | `git pull` + rebuild |
| `./chama.sh backup` | `backups/chamaessencia-AAAAMMDD-HHMMSS.archive.gz` |
| `./chama.sh restore <arquivo>` | Restaura um backup (substitui os dados) |

Backup diário: `0 3 * * * cd /caminho/chama-essencia && ./chama.sh backup >> backups/cron.log 2>&1`

## Desenvolvimento local

```bash
docker compose up -d mongo
cd backend && mvn spring-boot:run          # MONGO_URI se o Mongo tiver senha
cd frontend && npm install && npm start    # http://localhost:4200, proxy /api -> 8080
```

> No Windows, o `&` no nome da pasta quebra os atalhos `npm`/`npx`; rode o CLI direto:
> `node node_modules/@angular/cli/bin/ng.js serve --proxy-config proxy.conf.json`.

## Estrutura

```
backend/   auth (login, convites, usuários) · stock (insumos, compras/lotes, FIFO) · production (pacotes, Pricing)
           candle (velas prontas) · order (pedidos) · sale · balance · margin · settings
           apitoken (tokens e atividade do conector de IA)
mcp-server/ conector MCP: OAuth, ferramentas (src/tools) e regras entregues ao assistente
docs/      MCP.md
frontend/  pages/ production, orders, stock, sales, balance, estimate, settings, profile, help, login/cadastro/recuperação
docker/nginx/  gateway (TLS, rate limit, balanceamento)
```
